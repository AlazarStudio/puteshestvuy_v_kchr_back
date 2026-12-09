import asyncHandler from "express-async-handler"
import { prisma } from "../prisma.js"
import { firstQueryValue, isObjectId, parsePageLimit } from "../utils/validators.js"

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
    // null сравнивается по порядку типов BSON и попадает под lt, поэтому его исключаем явно
    { AND: [{ endAt: { not: null } }, { endAt: { lt: now } }] },
    { AND: [{ endAt: null }, { startAt: { lt: now } }] },
  ],
})

/** Контакты услуги лежат массивом {label, value, href}: схема href надёжнее подписи, но бывает пустой */
function contactsFromService(service) {
  const raw = Array.isArray(service?.data?.contacts) ? service.data.contacts : []
  const hrefOf = (c) => (typeof c?.href === "string" ? c.href.trim() : "")
  const valueOf = (c) => String(c?.value || "").trim() || null
  const byScheme = (prefix) => {
    const found = raw.find((c) => hrefOf(c).toLowerCase().startsWith(prefix))
    return found ? valueOf(found) : null
  }
  // У части услуг href пустой, и тип виден только по подписи
  const byLabel = (re) => {
    const found = raw.find((c) => !hrefOf(c) && re.test(String(c?.label || "")))
    return found ? valueOf(found) : null
  }
  const httpContacts = raw.filter((c) => {
    const href = hrefOf(c).toLowerCase()
    return href.startsWith("http://") || href.startsWith("https://")
  })
  // Подпись «Сайт» важнее порядка: иначе сайтом становится VK или Telegram
  const siteContact = httpContacts.find((c) => /сайт/i.test(String(c?.label || ""))) || httpContacts[0]
  return {
    phone: byScheme("tel:") || byLabel(/телефон/i),
    email: byScheme("mailto:") || byLabel(/почт|mail/i),
    site: siteContact ? hrefOf(siteContact) : byLabel(/сайт/i),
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
  const isPast = String(firstQueryValue(req.query.when) ?? "").trim() === "past"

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

  const promotion = isObjectId(idOrSlug)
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
  // Не-24-hex id в базе уронил бы выборку услуг Malformed ObjectID, поэтому фильтруем заранее
  const serviceIds = [...new Set(offers.map((o) => o.serviceId).filter(isObjectId))]
  const services = serviceIds.length
    ? await prisma.service.findMany({
        where: { id: { in: serviceIds }, isActive: true },
        select: { id: true, title: true, slug: true, address: true, data: true },
      })
    : []
  const servicesById = new Map(services.map((s) => [s.id, s]))

  // Карточка события афиши: снятое с публикации событие не показываем, акция живёт дальше
  let event = null
  if (isObjectId(promotion.eventId)) {
    event = await prisma.event.findFirst({
      where: { id: promotion.eventId, isActive: true },
      select: {
        id: true, title: true, slug: true, startAt: true, endAt: true,
        location: true, image: true, images: true, cardImage: true, category: true,
        // Название и описание афиши показываются справа от карточки события
        shortDescription: true,
      },
    })
  }

  // Обложки у события может не быть, а картинка лежит в галерее: нормализуем как в афише
  const eventCard = event ? { ...event, image: event.image || event.images?.[0] || null } : null

  res.json({
    ...promotion,
    image: promotion.image || promotion.images?.[0] || null,
    cardImage: promotion.cardImage || promotion.image || null,
    event: eventCard,
    offers: offers.map((offer) => {
      const service = offer.serviceId ? servicesById.get(offer.serviceId) : null
      const partner = service
        ? {
            name: service.title,
            // Своё изображение из акции важнее аватара услуги: его можно заменить
            // под конкретную акцию, не трогая карточку услуги
            icon: offer.partnerIcon || service.data?.avatar || null,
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
