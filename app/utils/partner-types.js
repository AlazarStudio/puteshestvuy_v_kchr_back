import { prisma } from "../prisma.js"

/**
 * Типы партнёров по умолчанию. Справочник живёт в БД, но на чистой базе
 * (и на проде после первого включения) select в админке не должен быть пустым
 */
export const DEFAULT_PARTNER_TYPES = ["Еда", "Прокат", "Отели", "Впечатления"]

/** Создаёт базовые типы, если справочник пуст. Вызывается из обоих контроллеров */
export async function ensurePartnerTypes() {
  const count = await prisma.partnerType.count()
  if (count > 0) return
  await prisma.partnerType.createMany({
    data: DEFAULT_PARTNER_TYPES.map((name, index) => ({ name, sortOrder: index })),
  })
}

/** Название типа: обрезка и сжатие пробелов, иначе «Еда » и «Еда» станут разными типами */
export const normalizePartnerTypeName = (value) =>
  String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 60)

/** Поиск по названию без учёта регистра: Mongo не умеет mode: insensitive */
export const findPartnerTypeByName = async (name) => {
  const items = await prisma.partnerType.findMany()
  const target = name.toLowerCase()
  return items.find((item) => item.name.toLowerCase() === target) || null
}
