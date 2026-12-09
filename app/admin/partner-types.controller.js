import asyncHandler from "express-async-handler"
import { prisma } from "../prisma.js"
import { isObjectId } from "../utils/validators.js"
import {
  ensurePartnerTypes,
  findPartnerTypeByName,
  normalizePartnerTypeName,
} from "../utils/partner-types.js"

// @desc    Справочник типов партнёров акций
// @route   GET /api/admin/partner-types
// @access  Admin
export const getPartnerTypes = asyncHandler(async (req, res) => {
  await ensurePartnerTypes()
  const items = await prisma.partnerType.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  })
  res.json({ items })
})

// @desc    Добавить тип партнёра
// @route   POST /api/admin/partner-types
// @access  Admin
export const createPartnerType = asyncHandler(async (req, res) => {
  const name = normalizePartnerTypeName(req.body.name)
  if (!name) {
    res.status(400)
    throw new Error("Укажите название типа")
  }

  const duplicate = await findPartnerTypeByName(name)
  if (duplicate) {
    res.status(400)
    throw new Error("Такой тип уже есть")
  }

  // Новый тип встаёт в конец, чтобы привычные порядок чипов на сайте не менялся
  const last = await prisma.partnerType.findFirst({ orderBy: { sortOrder: "desc" } })
  const created = await prisma.partnerType.create({
    data: { name, sortOrder: (last?.sortOrder ?? -1) + 1 },
  })

  res.status(201).json(created)
})

// @desc    Переименовать тип: партнёры получают новое название сразу
// @route   PATCH /api/admin/partner-types/:id
// @access  Admin
export const updatePartnerType = asyncHandler(async (req, res) => {
  if (!isObjectId(req.params.id)) {
    res.status(404)
    throw new Error("Тип не найден")
  }

  const existing = await prisma.partnerType.findUnique({ where: { id: req.params.id } })
  if (!existing) {
    res.status(404)
    throw new Error("Тип не найден")
  }

  const name = normalizePartnerTypeName(req.body.name)
  if (!name) {
    res.status(400)
    throw new Error("Укажите название типа")
  }

  const duplicate = await findPartnerTypeByName(name)
  if (duplicate && duplicate.id !== existing.id) {
    res.status(400)
    throw new Error("Такой тип уже есть")
  }

  // Офферы хранят тип строкой: переименование без переноса значения
  // оставило бы на сайте старые чипы у части акций
  const updated = await prisma.$transaction(async (tx) => {
    const item = await tx.partnerType.update({ where: { id: existing.id }, data: { name } })
    if (existing.name !== name) {
      await tx.promotionOffer.updateMany({
        where: { partnerType: existing.name },
        data: { partnerType: name },
      })
    }
    return item
  })

  res.json(updated)
})

// @desc    Удалить тип партнёра
// @route   DELETE /api/admin/partner-types/:id
// @access  Admin
export const deletePartnerType = asyncHandler(async (req, res) => {
  if (!isObjectId(req.params.id)) {
    res.status(404)
    throw new Error("Тип не найден")
  }

  const existing = await prisma.partnerType.findUnique({ where: { id: req.params.id } })
  if (!existing) {
    res.status(404)
    throw new Error("Тип не найден")
  }

  // Удаление типа не должно сиротить офферы: сначала их переносят на другой тип
  const usedCount = await prisma.promotionOffer.count({ where: { partnerType: existing.name } })
  if (usedCount > 0) {
    res.status(400)
    throw new Error(`Тип используется в предложениях партнёров: ${usedCount}. Сначала переназначьте их`)
  }

  await prisma.partnerType.delete({ where: { id: existing.id } })
  res.json({ message: "Тип удалён" })
})
