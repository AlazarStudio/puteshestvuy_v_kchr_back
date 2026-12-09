import asyncHandler from "express-async-handler"
import { prisma } from "../prisma.js"
import { firstQueryValue, isObjectId, parsePageLimit } from "../utils/validators.js"

const generateSlug = (title) => {
  return title
    .toLowerCase()
    .replace(/[а-яё]/g, (char) => {
      const map = {
        'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'yo',
        'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
        'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
        'ф': 'f', 'х': 'h', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'sch', 'ъ': '',
        'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
      }
      return map[char] || char
    })
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

const toNullableString = (value) => {
  if (value === undefined || value === null) return null
  const s = String(value).trim()
  return s === "" ? null : s
}

const toNullableNumber = (value) => {
  if (value === undefined || value === null || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Дата из тела запроса: нерабочая строка не должна ронять Prisma ошибкой валидации */
const toNullableDate = (value) => {
  if (value === undefined || value === null || value === "") return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Цвет из формы: только #rrggbb, иначе null (стили не должны ломаться произвольной строкой) */
const toNullableColor = (value) => {
  const color = String(value ?? "").trim()
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null
}

const HERO_STYLES = ["split", "wide"]
const HERO_BUTTON_VARIANTS = ["primary", "link"]

/** Кнопки широкого баннера: максимум три, пустые строки отбрасываются */
const normalizeHeroButtons = (buttons) => {
  if (!Array.isArray(buttons)) return []
  return buttons
    .map((button) => ({
      text: toNullableString(button?.text),
      href: toNullableString(button?.href),
      variant: HERO_BUTTON_VARIANTS.includes(button?.variant) ? button.variant : "primary",
    }))
    .filter((button) => button.text && button.href)
    .slice(0, 3)
}

/** Оффер из тела запроса → data для Prisma; serviceId идёт в базу только валидным ObjectId */
const offerData = (offer, index, promotionId) => ({
  promotionId,
  sortOrder: index,
  isMainPartner: !!offer.isMainPartner,
  partnerType: toNullableString(offer.partnerType) || "Еда",
  serviceId: isObjectId(offer.serviceId) ? String(offer.serviceId) : null,
  partnerName: toNullableString(offer.partnerName),
  partnerIcon: toNullableString(offer.partnerIcon),
  partnerLocation: toNullableString(offer.partnerLocation),
  partnerPhone: toNullableString(offer.partnerPhone),
  partnerEmail: toNullableString(offer.partnerEmail),
  partnerSite: toNullableString(offer.partnerSite),
  value: toNullableString(offer.value),
  offerText: toNullableString(offer.offerText),
  badge: toNullableString(offer.badge),
  cardColor: toNullableColor(offer.cardColor),
  badgeColor: toNullableColor(offer.badgeColor),
  scheduleStart: toNullableDate(offer.scheduleStart),
  scheduleEnd: toNullableDate(offer.scheduleEnd),
  scheduleLocation: toNullableString(offer.scheduleLocation),
  schedule: toNullableString(offer.schedule),
  howToGet: toNullableString(offer.howToGet),
})

/** Генеральный партнёр один: при нескольких флагах остаётся первый по порядку массива */
const normalizeMainPartner = (offers) => {
  let seen = false
  return offers.map((offer) => {
    if (!offer.isMainPartner) return offer
    if (seen) return { ...offer, isMainPartner: false }
    seen = true
    return offer
  })
}

/**
 * Офферы из тела запроса: форма и содержимое проверяются до записи,
 * чтобы сбой на одном оффере не оставил акцию без предложений.
 * null — поле не передано и офферы трогать не нужно
 */
const prepareOffers = (offers, res) => {
  if (offers === undefined) return null
  if (!Array.isArray(offers)) {
    res.status(400)
    throw new Error("Офферы должны быть массивом")
  }
  // Не-объекты (null, строки, числа) отбрасываем: Prisma на них падает
  const objects = offers.filter((offer) => offer && typeof offer === "object" && !Array.isArray(offer))
  // Массив без единого объекта — это мусор в теле, а не осознанная очистка списка
  // через offers: []; такой запрос отклоняем, чтобы опечатка клиента не стёрла офферы
  if (offers.length > 0 && !objects.length) {
    res.status(400)
    throw new Error("Офферы должны быть массивом объектов")
  }
  return normalizeMainPartner(objects)
}

/** Запись офферов пачкой в переданной транзакции */
const createOffers = async (tx, offers, promotionId) => {
  if (!offers.length) return
  await tx.promotionOffer.createMany({
    data: offers.map((offer, index) => offerData(offer, index, promotionId)),
  })
}

/** Строки программы: обрезаем пробелы и выбрасываем пустые */
const normalizeProgramItems = (programItems) =>
  Array.isArray(programItems) ? programItems.map(String).map((item) => item.trim()).filter(Boolean) : []

/** Картинки: только непустые строки, иначе images с null роняет Prisma */
const normalizeImages = (images) =>
  Array.isArray(images) ? images.filter((image) => typeof image === "string" && image.trim()) : []

const stringFields = ["ageLimit", "price", "location", "programTitle", "galleryStub", "photoBankUrl", "photoBankLabel"]

// @desc    Get promotions with pagination
// @route   GET /api/admin/promotions
// @access  Admin
export const getPromotions = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1)
  const limit = parsePageLimit(req.query.limit, 10)
  const skip = (page - 1) * limit
  // Повторённый ?search=a&search=b express отдаёт массивом — берём первое значение
  const search = String(firstQueryValue(req.query.search) ?? "").trim()

  const where = search
    ? {
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { location: { contains: search, mode: "insensitive" } },
        ],
      }
    : {}

  const sortBy = req.query.sortBy || "startAt"
  const sortOrder = req.query.sortOrder === "asc" ? "asc" : "desc"
  const sortFieldMap = {
    title: "title",
    startAt: "startAt",
    createdAt: "createdAt",
    isActive: "isActive",
  }
  const orderBy = { [sortFieldMap[sortBy] || "startAt"]: sortOrder }

  const [items, total] = await Promise.all([
    prisma.promotion.findMany({ where, skip, take: limit, orderBy }),
    prisma.promotion.count({ where }),
  ])

  res.json({
    items: items.map((item) => ({
      ...item,
      image: item.image || item.images?.[0] || null,
      cardImage: item.cardImage || item.image || null,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  })
})

// @desc    Get promotion by id with offers
// @route   GET /api/admin/promotions/:id
// @access  Admin
export const getPromotionById = asyncHandler(async (req, res) => {
  // Мусорный id до запроса: Prisma на невалидном ObjectId отвечает 500
  if (!isObjectId(req.params.id)) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  const promotion = await prisma.promotion.findUnique({ where: { id: req.params.id } })

  if (!promotion) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  // Авторский порядок: в админке офферы идут ровно так, как их расставили в форме.
  // Генерального партнёра наверх поднимает только публичный контроллер — по спеке сайта
  const offers = await prisma.promotionOffer.findMany({
    where: { promotionId: promotion.id },
    orderBy: { sortOrder: "asc" },
  })

  res.json({ ...promotion, offers })
})

// @desc    Create promotion with offers
// @route   POST /api/admin/promotions
// @access  Admin
export const createPromotion = asyncHandler(async (req, res) => {
  const {
    title, startAt, endAt, shortDescription, image, cardImage, ageLimit, price,
    location, latitude, longitude, programTitle, programItems, eventId,
    images, galleryStub, photoBankUrl, photoBankLabel, heroStyle, heroButtons,
    isActive, offers,
  } = req.body

  const cleanTitle = String(title ?? "").trim()
  if (!cleanTitle) {
    res.status(400)
    throw new Error("Название обязательно")
  }
  if (!startAt) {
    res.status(400)
    throw new Error("Дата начала обязательна")
  }
  if (endAt && new Date(endAt) < new Date(startAt)) {
    res.status(400)
    throw new Error("Окончание акции не может быть раньше начала")
  }

  // Офферы проверяются до записи, а создаются вместе с акцией в одной транзакции:
  // иначе сбой на офферах оставит акцию без предложений
  const offerRows = prepareOffers(offers, res)

  const promotion = await prisma.$transaction(async (tx) => {
    const created = await tx.promotion.create({
      data: {
        title: cleanTitle,
        slug: generateSlug(cleanTitle) + "-" + Date.now(),
        shortDescription: toNullableString(shortDescription),
        image: toNullableString(image),
        cardImage: toNullableString(cardImage),
        startAt: new Date(startAt),
        endAt: endAt ? new Date(endAt) : null,
        ageLimit: toNullableString(ageLimit),
        price: toNullableString(price),
        location: toNullableString(location),
        latitude: toNullableNumber(latitude),
        longitude: toNullableNumber(longitude),
        programTitle: toNullableString(programTitle),
        programItems: normalizeProgramItems(programItems),
        eventId: isObjectId(eventId) ? String(eventId) : null,
        images: normalizeImages(images),
        galleryStub: toNullableString(galleryStub),
        photoBankUrl: toNullableString(req.body.photoBankUrl),
        photoBankLabel: toNullableString(req.body.photoBankLabel),
        heroStyle: HERO_STYLES.includes(req.body.heroStyle) ? req.body.heroStyle : "split",
        heroButtons: normalizeHeroButtons(req.body.heroButtons),
        isActive: Boolean(isActive),
      },
    })

    await createOffers(tx, offerRows || [], created.id)
    return created
  })

  res.status(201).json(promotion)
})

// @desc    Update promotion; offers приходят массивом и заменяются целиком
// @route   PUT /api/admin/promotions/:id
// @access  Admin
export const updatePromotion = asyncHandler(async (req, res) => {
  // Мусорный id до запроса: Prisma на невалидном ObjectId отвечает 500
  if (!isObjectId(req.params.id)) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  const existing = await prisma.promotion.findUnique({ where: { id: req.params.id } })

  if (!existing) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  // Сравниваем итоговые края: при частичном обновлении недостающий берётся из сохранённой записи
  const nextStartAt = req.body.startAt !== undefined ? req.body.startAt : existing.startAt
  const nextEndAt = req.body.endAt !== undefined ? req.body.endAt : existing.endAt
  if (nextEndAt && nextStartAt && new Date(nextEndAt) < new Date(nextStartAt)) {
    res.status(400)
    throw new Error("Окончание акции не может быть раньше начала")
  }

  const updateData = {}
  if (req.body.title !== undefined) {
    const nextTitle = String(req.body.title ?? "").trim()
    if (!nextTitle) {
      res.status(400)
      throw new Error("Название обязательно")
    }
    updateData.title = nextTitle
  }
  if (req.body.shortDescription !== undefined) updateData.shortDescription = req.body.shortDescription || null
  if (req.body.image !== undefined) updateData.image = req.body.image || null
  if (req.body.cardImage !== undefined) updateData.cardImage = req.body.cardImage || null
  if (req.body.startAt !== undefined) updateData.startAt = new Date(req.body.startAt)
  if (req.body.endAt !== undefined) updateData.endAt = req.body.endAt ? new Date(req.body.endAt) : null
  for (const field of stringFields) {
    if (req.body[field] !== undefined) updateData[field] = toNullableString(req.body[field])
  }
  if (req.body.latitude !== undefined) updateData.latitude = toNullableNumber(req.body.latitude)
  if (req.body.longitude !== undefined) updateData.longitude = toNullableNumber(req.body.longitude)
  if (req.body.programItems !== undefined) updateData.programItems = normalizeProgramItems(req.body.programItems)
  if (req.body.eventId !== undefined) updateData.eventId = isObjectId(req.body.eventId) ? String(req.body.eventId) : null
  if (req.body.images !== undefined) updateData.images = normalizeImages(req.body.images)
  if (req.body.heroStyle !== undefined) {
    updateData.heroStyle = HERO_STYLES.includes(req.body.heroStyle) ? req.body.heroStyle : "split"
  }
  if (req.body.heroButtons !== undefined) updateData.heroButtons = normalizeHeroButtons(req.body.heroButtons)
  if (req.body.isActive !== undefined) updateData.isActive = Boolean(req.body.isActive)

  // Офферы проверяются до записи: замена идёт одной транзакцией, падение откатывает всё
  const offerRows = prepareOffers(req.body.offers, res)

  const promotion = await prisma.$transaction(async (tx) => {
    const updated = await tx.promotion.update({ where: { id: req.params.id }, data: updateData })

    // Офферы заменяются целиком: внешних ссылок на них нет, а сверка по id ради
    // сохранения идентификаторов усложняет код без выгоды
    if (offerRows) {
      await tx.promotionOffer.deleteMany({ where: { promotionId: updated.id } })
      await createOffers(tx, offerRows, updated.id)
    }

    return updated
  })

  res.json(promotion)
})

// @desc    Delete promotion
// @route   DELETE /api/admin/promotions/:id
// @access  Admin
export const deletePromotion = asyncHandler(async (req, res) => {
  // Мусорный id до запроса: Prisma на невалидном ObjectId отвечает 500
  if (!isObjectId(req.params.id)) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  const existing = await prisma.promotion.findUnique({ where: { id: req.params.id } })

  if (!existing) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  // Офферы уходят каскадом (onDelete: Cascade); файлы на диске остаются, как у событий
  await prisma.promotion.delete({ where: { id: req.params.id } })

  res.json({ message: "Акция удалена" })
})
