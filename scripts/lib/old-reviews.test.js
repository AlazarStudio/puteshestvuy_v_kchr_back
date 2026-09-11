import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  normalizeKey,
  ratingFromLabel,
  authorNameOf,
  avatarFileName,
  dedupKey,
  indexByTitle,
  titleCollisions,
  resolveTarget,
  isDuplicate,
  FK_FIELD,
  orphanOldCopies,
  otherOrphans,
} from './old-reviews.js'

test('normalizeKey сводит регистр, ё и знаки препинания', () => {
  assert.equal(
    normalizeKey('Медовые окрестности: Медовые водопады – Рим-гора'),
    normalizeKey('Медовые окрестности: Медовые водопады- Рим-гора')
  )
  assert.equal(normalizeKey('Ёлка  №1'), 'елка 1')
  assert.equal(normalizeKey(null), '')
})

test('ratingFromLabel переводит подпись старой платформы в 1..5', () => {
  assert.equal(ratingFromLabel('Five'), 5)
  assert.equal(ratingFromLabel('Two'), 2)
  assert.equal(ratingFromLabel(undefined), 5)
})

test('authorNameOf: имя и фамилия либо аноним', () => {
  assert.equal(authorNameOf({ firstName: 'Марк', lastName: 'Х' }), 'Марк Х')
  assert.equal(authorNameOf({ firstName: 'Марк', lastName: null }), 'Марк')
  assert.equal(authorNameOf({ firstName: null, lastName: null }), 'Анонимный пользователь')
  assert.equal(authorNameOf(null), 'Анонимный пользователь')
})

test('avatarFileName: расширение из URL, чужое расширение и без файла — null', () => {
  assert.equal(
    avatarFileName({ id: 17, file: 'https://api.путешествуйвкчр.рф/media/temp_aG2PBPw.jpeg' }),
    'old-avatar-17.jpeg'
  )
  assert.equal(avatarFileName({ id: 4, file: 'https://example.org/a.PNG' }), 'old-avatar-4.png')
  assert.equal(avatarFileName({ id: 3, file: 'https://example.org/photo.HEIC' }), null)
  assert.equal(avatarFileName({ id: 3, file: null }), null)
  assert.equal(avatarFileName(null), null)
})

test('resolveTarget: место, услуга-гид, маршрут, нет объекта, нет в снимке', () => {
  const ctx = {
    attractionsById: new Map([
      [15, { name: 'Гора Эльбрус' }],
      [609, { name: 'Урусов Ренат Хаджимуратович' }],
      [34, { name: 'Альплагерь Узун-къол' }],
    ]),
    routesById: new Map([[21, { name: 'Медовые окрестности: Медовые водопады- Рим-гора' }]]),
    places: indexByTitle([{ id: 'p1', title: 'Гора Эльбрус' }]),
    services: indexByTitle([{ id: 's1', title: 'Урусов Ренат Хаджимуратович' }]),
    routes: indexByTitle([{ id: 'r1', title: 'Медовые окрестности: Медовые водопады – Рим-гора' }]),
  }
  assert.deepEqual(resolveTarget({ attractionId: 15 }, ctx), {
    entityType: 'place',
    entity: { id: 'p1', title: 'Гора Эльбрус' },
  })
  assert.equal(resolveTarget({ attractionId: 609 }, ctx).entityType, 'service')
  assert.equal(resolveTarget({ routeId: 21 }, ctx).entityType, 'route')
  assert.equal(resolveTarget({ attractionId: 34 }, ctx).reason, 'нет объекта: Альплагерь Узун-къол')
  assert.match(resolveTarget({ attractionId: 999 }, ctx).reason, /не найдена в снимке/)
  assert.match(resolveTarget({ routeId: 999 }, ctx).reason, /не найден в снимке/)
})

test('resolveTarget: одно название у места и услуги — выигрывает место', () => {
  const ctx = {
    attractionsById: new Map([[7, { name: 'Медовые водопады' }]]),
    routesById: new Map(),
    places: indexByTitle([{ id: 'p1', title: 'Медовые водопады' }]),
    services: indexByTitle([{ id: 's1', title: 'Медовые водопады' }]),
    routes: indexByTitle([]),
  }
  assert.deepEqual(resolveTarget({ attractionId: 7 }, ctx), {
    entityType: 'place',
    entity: { id: 'p1', title: 'Медовые водопады' },
  })
})

test('titleCollisions: названия, совпадающие после нормализации', () => {
  assert.deepEqual(
    titleCollisions([{ title: 'Перевал Гум-Баши' }, { title: 'перевал гум баши' }, { title: 'Другое' }]),
    ['Перевал Гум-Баши']
  )
  assert.deepEqual(titleCollisions([{ title: 'Гора Эльбрус' }, { title: 'Домбай' }]), [])
})

test('isDuplicate сравнивает нормализованный текст', () => {
  const texts = new Set([normalizeKey('Шикарное место!')])
  assert.equal(isDuplicate('шикарное  место', texts), true)
  assert.equal(isDuplicate('Другое', texts), false)
})

test('FK_FIELD: у каждого типа из resolveTarget есть внешний ключ', () => {
  for (const type of ['place', 'service', 'route']) {
    assert.equal(typeof FK_FIELD[type], 'string', `нет внешнего ключа для ${type}`)
    assert.ok(FK_FIELD[type].endsWith('Id'), `${type}: ${FK_FIELD[type]}`)
  }
})

test('dedupKey: эмодзи-отзывы не схлопываются в один ключ', () => {
  assert.notEqual(dedupKey('🔥🔥🔥'), dedupKey('♥️'))
  assert.equal(dedupKey('Шикарное место!'), normalizeKey('Шикарное место!'))
  assert.equal(isDuplicate('♥️', new Set([dedupKey('🔥🔥🔥')])), false)
})

test('orphanOldCopies / otherOrphans: сироты делятся на копии старых отзывов и прочие', () => {
  const idsByType = { place: new Set(['p1']), service: new Set(), route: new Set() }
  const oldTextKeys = new Set([dedupKey('Шикарное место')])
  const reviews = [
    { id: 'a', text: 'Шикарное место', entityType: 'place', entityId: 'p1' },
    { id: 'b', text: 'шикарное место!', entityType: 'place', entityId: 'deleted' },
    { id: 'c', text: 'Совсем другой текст', entityType: 'place', entityId: 'deleted' },
    { id: 'd', text: 'Шикарное место', entityType: 'service', entityId: 'gone' },
  ]
  assert.deepEqual(orphanOldCopies(reviews, idsByType, oldTextKeys).map((r) => r.id), ['b', 'd'])
  assert.deepEqual(otherOrphans(reviews, idsByType, oldTextKeys).map((r) => r.id), ['c'])
})
