import asyncHandler from "express-async-handler"
import { prisma } from "../prisma.js"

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

/** Оффер из тела запроса → data для Prisma */
const offerData = (offer, index, promotionId) => ({
  promotionId,
  sortOrder: index,
  isMainPartner: !!offer.isMainPartner,
  partnerType: toNullableString(offer.partnerType) || "Еда",
  serviceId: toNullableString(offer.serviceId),
  partnerName: toNullableString(offer.partnerName),
  partnerIcon: toNullableString(offer.partnerIcon),
  partnerLocation: toNullableString(offer.partnerLocation),
  partnerPhone: toNullableString(offer.partnerPhone),
  partnerEmail: toNullableString(offer.partnerEmail),
  partnerSite: toNullableString(offer.partnerSite),
  value: toNullableString(offer.value),
  offerText: toNullableString(offer.offerText),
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

const stringFields = ["ageLimit", "price", "location", "programTitle", "galleryStub"]

// @desc    Get promotions with pagination
// @route   GET /api/admin/promotions
// @access  Admin
export const getPromotions = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1)
  const limit = parseInt(req.query.limit) || 10
  const skip = (page - 1) * limit
  const search = req.query.search || ""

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
  const promotion = await prisma.promotion.findUnique({ where: { id: req.params.id } })

  if (!promotion) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  const offers = await prisma.promotionOffer.findMany({
    where: { promotionId: promotion.id },
    orderBy: [{ isMainPartner: "desc" }, { sortOrder: "asc" }],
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
    images, galleryStub, isActive, offers,
  } = req.body

  if (!title) {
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

  const promotion = await prisma.promotion.create({
    data: {
      title,
      slug: generateSlug(title) + "-" + Date.now(),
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
      programItems: Array.isArray(programItems) ? programItems.filter(Boolean) : [],
      eventId: toNullableString(eventId),
      images: Array.isArray(images) ? images : [],
      galleryStub: toNullableString(galleryStub),
      isActive: Boolean(isActive),
    },
  })

  const normalized = normalizeMainPartner(Array.isArray(offers) ? offers : [])
  for (let i = 0; i < normalized.length; i += 1) {
    await prisma.promotionOffer.create({ data: offerData(normalized[i], i, promotion.id) })
  }

  res.status(201).json(promotion)
})

// @desc    Update promotion; offers приходят массивом и заменяются целиком
// @route   PUT /api/admin/promotions/:id
// @access  Admin
export const updatePromotion = asyncHandler(async (req, res) => {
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
  if (req.body.title !== undefined) updateData.title = req.body.title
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
  if (req.body.programItems !== undefined) {
    updateData.programItems = Array.isArray(req.body.programItems) ? req.body.programItems.filter(Boolean) : []
  }
  if (req.body.eventId !== undefined) updateData.eventId = req.body.eventId || null
  if (req.body.images !== undefined) updateData.images = Array.isArray(req.body.images) ? req.body.images : []
  if (req.body.isActive !== undefined) updateData.isActive = Boolean(req.body.isActive)

  const promotion = await prisma.promotion.update({ where: { id: req.params.id }, data: updateData })

  // Офферы заменяются целиком: внешних ссылок на них нет, а сверка по id ради
  // сохранения идентификаторов усложняет код без выгоды
  if (req.body.offers !== undefined) {
    await prisma.promotionOffer.deleteMany({ where: { promotionId: promotion.id } })
    const normalized = normalizeMainPartner(Array.isArray(req.body.offers) ? req.body.offers : [])
    for (let i = 0; i < normalized.length; i += 1) {
      await prisma.promotionOffer.create({ data: offerData(normalized[i], i, promotion.id) })
    }
  }

  res.json(promotion)
})

// @desc    Delete promotion
// @route   DELETE /api/admin/promotions/:id
// @access  Admin
export const deletePromotion = asyncHandler(async (req, res) => {
  const existing = await prisma.promotion.findUnique({ where: { id: req.params.id } })

  if (!existing) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  // Офферы уходят каскадом (onDelete: Cascade); файлы на диске остаются, как у событий
  await prisma.promotion.delete({ where: { id: req.params.id } })

  res.json({ message: "Акция удалена" })
})
