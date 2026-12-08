import asyncHandler from "express-async-handler"
import { prisma } from "../prisma.js"
import { parsePageLimit } from "../utils/validators.js"

// Действующая акция: конец в будущем, а если конца нет — начало в будущем.
// Условие повторяет трактовку из афиши (events.public.controller.js): общей функции в проекте нет
const upcomingWhere = (now) => ({
  isActive: true,
  OR: [
    { endAt: { gte: now } },
    { AND: [{ endAt: null }, { startAt: { gte: now } }] },
  ],
})

const pastWhere = (now) => ({
  isActive: true,
  OR: [
    { endAt: { lt: now } },
    { AND: [{ endAt: null }, { startAt: { lt: now } }] },
  ],
})

/** Контакты услуги лежат массивом {label, value, href} — телефон/почта/сайт ищем по схеме href */
function contactsFromService(service) {
  const raw = Array.isArray(service?.data?.contacts) ? service.data.contacts : []
  const byScheme = (prefix) => {
    const found = raw.find((c) => typeof c?.href === "string" && c.href.toLowerCase().startsWith(prefix))
    return found ? String(found.value || "").trim() || null : null
  }
  const site = raw.find((c) => {
    if (typeof c?.href !== "string") return false
    const href = c.href.toLowerCase()
    return href.startsWith("http://") || href.startsWith("https://")
  })
  return {
    phone: byScheme("tel:"),
    email: byScheme("mailto:"),
    site: site ? site.href : null,
  }
}

/** Партнёр, введённый руками: тот же набор полей, что даёт карточка услуги */
function manualPartner(offer) {
  return {
    name: offer.partnerName,
    icon: offer.partnerIcon,
    location: offer.partnerLocation,
    phone: offer.partnerPhone,
    email: offer.partnerEmail,
    site: offer.partnerSite,
    serviceSlug: null,
    fromCatalog: false,
  }
}

// @desc    Get active promotions (public, no auth)
// @route   GET /api/promotions
export const getPromotionsPublic = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1)
  const limit = parsePageLimit(req.query.limit, 12)
  const skip = (page - 1) * limit
  // Всё, кроме явного past, считается действующим: мусор в параметре не отдаёт пустоту
  const isPast = (req.query.when || "").trim() === "past"

  const now = new Date()
  const where = isPast ? pastWhere(now) : upcomingWhere(now)

  const [items, total] = await Promise.all([
    prisma.promotion.findMany({
      where,
      skip,
      take: limit,
      orderBy: { startAt: isPast ? "desc" : "asc" },
    }),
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

// @desc    Get promotion by slug or id (public, no auth)
// @route   GET /api/promotions/:idOrSlug
export const getPromotionByIdOrSlugPublic = asyncHandler(async (req, res) => {
  const idOrSlug = req.params.idOrSlug
  const isObjectId = /^[a-f0-9]{24}$/i.test(idOrSlug)

  const promotion = isObjectId
    ? await prisma.promotion.findFirst({ where: { id: idOrSlug, isActive: true } })
    : await prisma.promotion.findFirst({ where: { slug: idOrSlug, isActive: true } })

  if (!promotion) {
    res.status(404)
    throw new Error("Акция не найдена")
  }

  const offers = await prisma.promotionOffer.findMany({
    where: { promotionId: promotion.id },
    // Генеральный партнёр всегда первым, остальные — в заданном порядке
    orderBy: [{ isMainPartner: "desc" }, { sortOrder: "asc" }],
  })

  // Партнёры из каталога выбираются одним запросом на всю акцию
  const serviceIds = [...new Set(offers.map((o) => o.serviceId).filter(Boolean))]
  const services = serviceIds.length
    ? await prisma.service.findMany({
        where: { id: { in: serviceIds }, isActive: true },
        select: { id: true, title: true, slug: true, address: true, data: true },
      })
    : []
  const servicesById = new Map(services.map((s) => [s.id, s]))

  // Карточка события афиши: снятое с публикации событие не показываем, акция живёт дальше
  let event = null
  if (promotion.eventId) {
    event = await prisma.event.findFirst({
      where: { id: promotion.eventId, isActive: true },
      select: {
        id: true, title: true, slug: true, startAt: true, endAt: true,
        location: true, image: true, cardImage: true, category: true,
      },
    })
  }

  res.json({
    ...promotion,
    image: promotion.image || promotion.images?.[0] || null,
    cardImage: promotion.cardImage || promotion.image || null,
    event,
    offers: offers.map((offer) => {
      const service = offer.serviceId ? servicesById.get(offer.serviceId) : null
      const partner = service
        ? {
            name: service.title,
            icon: service.data?.avatar || offer.partnerIcon || null,
            location: service.address || offer.partnerLocation || null,
            ...contactsFromService(service),
            serviceSlug: service.slug,
            fromCatalog: true,
          }
        : manualPartner(offer)
      return { ...offer, partner }
    }),
  })
})
