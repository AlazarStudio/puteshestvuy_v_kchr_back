// Чистые функции переноса отзывов со старой платформы: без Prisma и сети,
// чтобы их проверял node --test. Сам импорт — scripts/import-old-reviews.js.

/** Ключ для сравнения названий и текстов: регистр, ё и любые знаки не в счёт */
export const normalizeKey = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/g, ' ')
    .trim()

const RATING_BY_LABEL = { One: 1, Two: 2, Three: 3, Four: 4, Five: 5 }

/** Оценка старой платформы приходит подписью starRate.label; в снимке у всех 41 отзыва она Five, фолбэк на 5 — на случай новых данных */
export const ratingFromLabel = (label) => RATING_BY_LABEL[label] ?? 5

export const authorNameOf = (createdBy) =>
  [createdBy?.firstName, createdBy?.lastName].filter(Boolean).join(' ').trim() || 'Анонимный пользователь'

const AVATAR_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp'])

/**
 * Имя файла в uploads/ для аватара автора: один файл на автора, расширение из URL.
 * Неизвестное или отсутствующее расширение — null: HEIC под именем .jpg ломает конвейер вариантов sharp,
 * лучше оставить автора без аватара.
 */
export const avatarFileName = (createdBy) => {
  if (!createdBy?.file || createdBy.id == null) return null
  let ext = null
  try {
    const match = new URL(createdBy.file).pathname.match(/\.([a-z0-9]+)$/i)
    if (match && AVATAR_EXTENSIONS.has(match[1].toLowerCase())) ext = match[1].toLowerCase()
  } catch {
    // не URL — расширения нет
  }
  return ext ? `old-avatar-${createdBy.id}.${ext}` : null
}

/** Ключ дубля: нормализованный текст, а для текста из одних эмодзи или знаков — сам текст без пробелов по краям */
export const dedupKey = (text) => normalizeKey(text) || String(text || '').trim()

/** Карта «нормализованное название → запись» для мест, услуг и маршрутов новой базы */
export const indexByTitle = (rows) => new Map(rows.map((row) => [normalizeKey(row.title), row]))

/** Названия, которые после нормализации совпадают у нескольких записей — их надо показать в отчёте */
export const titleCollisions = (rows) => {
  const byKey = new Map()
  for (const row of rows) {
    const key = normalizeKey(row.title)
    byKey.set(key, [...(byKey.get(key) || []), row])
  }
  return [...byKey.values()].filter((group) => group.length > 1).map((group) => group[0].title)
}

/**
 * Куда привязать старый отзыв.
 * Отзыв достопримечательности: место по названию, иначе услуга — гиды в новой
 * базе хранятся услугами с ФИО в title. Отзыв маршрута: маршрут по названию.
 * @returns {{ entityType: 'place'|'service'|'route', entity: { id, title } } | { reason: string }}
 */
export const resolveTarget = (review, { attractionsById, routesById, places, services, routes }) => {
  if (review.routeId != null) {
    const old = routesById.get(review.routeId)
    if (!old) return { reason: `маршрут ${review.routeId} не найден в снимке` }
    const route = routes.get(normalizeKey(old.name))
    return route ? { entityType: 'route', entity: route } : { reason: `нет объекта: ${old.name}` }
  }
  const old = attractionsById.get(review.attractionId)
  if (!old) return { reason: `достопримечательность ${review.attractionId} не найдена в снимке` }
  const key = normalizeKey(old.name)
  const place = places.get(key)
  if (place) return { entityType: 'place', entity: place }
  const service = services.get(key)
  if (service) return { entityType: 'service', entity: service }
  return { reason: `нет объекта: ${old.name}` }
}

export const isDuplicate = (text, existingTexts) => existingTexts.has(dedupKey(text))

/** Публичные контроллеры пишут и полиморфную пару, и внешний ключ — повторяем */
export const FK_FIELD = { place: 'placeId', service: 'serviceId', route: 'routeId' }

/**
 * Осиротевшие копии старых отзывов: объекта уже нет, а текст совпадает с отзывом
 * старой платформы. Только их скрипт удаляет; прочие отзывы без объекта не трогает.
 * @param reviews — [{ id, text, entityType, entityId, ... }] все отзывы базы
 * @param idsByType — { place: Set, service: Set, route: Set } id живых объектов
 * @param oldTextKeys — Set из dedupKey текстов старой платформы
 */
export const orphanOldCopies = (reviews, idsByType, oldTextKeys) =>
  reviews.filter((r) => !idsByType[r.entityType]?.has(r.entityId) && oldTextKeys.has(dedupKey(r.text)))

/** Отзывы без объекта, которых нет в снимке старой платформы — их только считаем */
export const otherOrphans = (reviews, idsByType, oldTextKeys) =>
  reviews.filter((r) => !idsByType[r.entityType]?.has(r.entityId) && !oldTextKeys.has(dedupKey(r.text)))
