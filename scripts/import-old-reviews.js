import dotenv from 'dotenv'
dotenv.config()

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'fs'
import { join } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'

import { prisma } from '../app/prisma.js'
import { updateEntityRating } from '../app/utils/rating.js'
import { uploadsDir } from '../app/utils/imageUpload.js'
import {
  FK_FIELD,
  authorNameOf,
  avatarFileName,
  dedupKey,
  indexByTitle,
  isDuplicate,
  orphanOldCopies,
  otherOrphans,
  ratingFromLabel,
  resolveTarget,
  titleCollisions,
} from './lib/old-reviews.js'

// Перенос отзывов со старой платформы (Django, api.путешествуйвкчр.рф) из снимков
// её API в data/old-platform/. Без --apply — только отчёт, что было бы создано.
// Повторный запуск ничего не дублирует: совпадение текста у того же объекта — пропуск.
// Осиротевшие копии старых отзывов — объект удалён, текст есть в снимке — при --apply удаляются.

const execFileAsync = promisify(execFile)
const DATA_DIR = join(process.cwd(), 'data', 'old-platform')

const load = (name) => JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8'))

// Системный curl с -k: сертификат старого сервера просрочен, Node-овый fetch на него не пойдёт.
// Только https, без шелла, один файл на автора — повторно не качаем.
async function downloadAvatar(url, fileName) {
  const dest = join(uploadsDir, fileName)
  if (existsSync(dest) && statSync(dest).size > 0) return { ok: true }
  // Качаем во временный .part: оборванная загрузка не оставит битый файл на месте аватара
  const part = `${dest}.part`
  try {
    await execFileAsync(
      'curl',
      ['-k', '-f', '-sL', '--max-time', '20', '--proto', '=https', '--proto-redir', '=https', '-o', part, '--', url],
      { timeout: 25000 }
    )
    if (!existsSync(part) || statSync(part).size === 0) {
      try {
        if (existsSync(part)) unlinkSync(part)
      } catch {
        // файл занят — оставляем, следующий запуск перезапишет
      }
      return { ok: false, error: 'пустой файл' }
    }
    renameSync(part, dest)
    return { ok: true }
  } catch (e) {
    try {
      if (existsSync(part)) unlinkSync(part)
    } catch {
      // файл занят — оставляем, следующий запуск перезапишет
    }
    return { ok: false, error: e?.message || 'curl failed' }
  }
}

async function importOldReviews({ apply }) {
  console.log(
    apply ? 'Режим: ЗАПИСЬ — отзывы будут созданы, аватары скачаны' : 'Режим: сухой прогон, база не меняется'
  )
  console.log(`Аватары: ${uploadsDir}`)
  console.log('')
  if (apply) mkdirSync(uploadsDir, { recursive: true })

  const attractions = load('attractions.json')
  const oldRoutes = load('routes.json')
  const oldReviews = [...load('attraction_reviews.json'), ...load('route_reviews.json')]

  const [places, services, routes, existingReviews] = await Promise.all([
    prisma.place.findMany({ select: { id: true, title: true } }),
    prisma.service.findMany({ select: { id: true, title: true } }),
    prisma.route.findMany({ select: { id: true, title: true } }),
    prisma.review.findMany({
      select: { id: true, text: true, entityType: true, entityId: true, entityTitle: true },
    }),
  ])
  const ctx = {
    attractionsById: new Map(attractions.map((a) => [a.id, a])),
    routesById: new Map(oldRoutes.map((r) => [r.id, r])),
    places: indexByTitle(places),
    services: indexByTitle(services),
    routes: indexByTitle(routes),
  }

  const idsByType = {
    place: new Set(places.map((p) => p.id)),
    service: new Set(services.map((s) => s.id)),
    route: new Set(routes.map((r) => r.id)),
  }
  const oldTextKeys = new Set(oldReviews.map((r) => dedupKey(r.text)).filter(Boolean))
  const orphans = orphanOldCopies(existingReviews, idsByType, oldTextKeys)
  const untouchedOrphans = otherOrphans(existingReviews, idsByType, oldTextKeys).length

  // Одинаковые названия в новой базе: в карту попадёт только последняя запись — предупреждаем
  for (const [label, rows] of [
    ['мест', places],
    ['услуг', services],
    ['маршрутов', routes],
  ]) {
    for (const title of titleCollisions(rows)) {
      console.warn(`Внимание: несколько ${label} с одним названием: «${title}» — отзыв уйдёт последнему из findMany`)
    }
  }

  // Тексты существующих отзывов по цели — для дублей; множество цели пополняется по ходу прогона,
  // чтобы два одинаковых старых отзыва не легли оба
  const textsByTarget = new Map()
  for (const r of existingReviews) {
    const key = `${r.entityType}:${r.entityId}`
    if (!textsByTarget.has(key)) textsByTarget.set(key, new Set())
    textsByTarget.get(key).add(dedupKey(r.text))
  }
  const textsOf = (entityType, entityId) => {
    const key = `${entityType}:${entityId}`
    if (!textsByTarget.has(key)) textsByTarget.set(key, new Set())
    return textsByTarget.get(key)
  }

  const stats = { created: 0, duplicates: 0, emptyText: 0, badDate: 0, unmatched: [], avatarFailed: [], avatars: 0 }
  const touched = new Map()
  const avatarByAuthor = new Map()

  for (const review of oldReviews) {
    const text = String(review.text || '').trim()
    if (!text) {
      stats.emptyText++
      continue
    }
    const target = resolveTarget(review, ctx)
    if (!target.entity) {
      stats.unmatched.push(target.reason)
      continue
    }
    const { entityType, entity } = target
    // пересчёт и для целей, где были только дубли — повторный запуск после обрыва чинит рейтинги
    touched.set(`${entityType}:${entity.id}`, { entityType, entityId: entity.id })
    const texts = textsOf(entityType, entity.id)
    if (isDuplicate(text, texts)) {
      stats.duplicates++
      continue
    }

    const authorName = authorNameOf(review.createdBy)
    const rating = ratingFromLabel(review.starRate?.label)
    const createdAt = new Date(review.createdDttm)
    if (Number.isNaN(createdAt.getTime())) {
      stats.badDate++
      continue
    }

    let authorAvatar = null
    const fileName = avatarFileName(review.createdBy)
    if (fileName) {
      const authorId = review.createdBy.id
      if (!avatarByAuthor.has(authorId)) {
        const result = apply ? await downloadAvatar(review.createdBy.file, fileName) : { ok: true }
        if (result.ok) {
          stats.avatars++
          avatarByAuthor.set(authorId, `/uploads/${fileName}`)
        } else {
          stats.avatarFailed.push(`${authorName}: ${review.createdBy.file} (${result.error})`)
          avatarByAuthor.set(authorId, null)
        }
      }
      authorAvatar = avatarByAuthor.get(authorId)
    }

    if (apply) {
      await prisma.review.create({
        data: {
          authorName,
          authorAvatar,
          rating,
          text,
          status: 'approved',
          createdAt,
          entityType,
          entityId: entity.id,
          entityTitle: entity.title,
          [FK_FIELD[entityType]]: entity.id,
        },
      })
    }
    console.log(
      `[${apply ? 'создан' : 'создать'}] ${authorName} ★${rating} → ${entityType} «${entity.title}» (${createdAt.toISOString().slice(0, 10)})`
    )
    texts.add(dedupKey(text))
    stats.created++
  }

  for (const orphan of orphans) {
    console.log(
      `[${apply ? 'удалена сирота' : 'удалить сироту'}] ${orphan.entityType} «${orphan.entityTitle || orphan.entityId}» — «${String(orphan.text).trim().slice(0, 60)}»`
    )
  }
  if (apply && orphans.length) {
    await prisma.review.deleteMany({ where: { id: { in: orphans.map((o) => o.id) } } })
  }

  if (apply) {
    for (const { entityType, entityId } of touched.values()) {
      await updateEntityRating(entityType, entityId)
    }
  }

  console.log(
    `\nИтого: ${apply ? 'создано' : 'к созданию'} ${stats.created}, дублей ${stats.duplicates}, пустых ${stats.emptyText}, без объекта ${stats.unmatched.length}, затронуто объектов ${touched.size}, аватаров ${apply ? 'скачано' : 'к скачиванию'} ${stats.avatars}, битых дат ${stats.badDate}, сирот ${apply ? 'удалено' : 'к удалению'} ${orphans.length}`
  )
  const unmatchedByReason = new Map()
  for (const reason of stats.unmatched) unmatchedByReason.set(reason, (unmatchedByReason.get(reason) || 0) + 1)
  for (const [reason, count] of unmatchedByReason) console.log(`  ${reason}${count > 1 ? ` ×${count}` : ''}`)
  for (const item of stats.avatarFailed) console.log(`  аватар не скачан: ${item}`)
  if (untouchedOrphans) console.log(`  отзывов без объекта не из старой платформы (не трогаем): ${untouchedOrphans}`)
  if (!apply) console.log('Запустить с флагом --apply, чтобы записать отзывы.')
}

importOldReviews({ apply: process.argv.includes('--apply') })
  .catch((e) => {
    console.error('Ошибка:', e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
