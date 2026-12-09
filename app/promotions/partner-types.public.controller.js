import asyncHandler from "express-async-handler"
import { prisma } from "../prisma.js"
import { ensurePartnerTypes } from "../utils/partner-types.js"

// @desc    Справочник типов партнёров для чипов публичной страницы акции
// @route   GET /api/partner-types
// @access  Public
export const getPartnerTypesPublic = asyncHandler(async (req, res) => {
  await ensurePartnerTypes()
  const items = await prisma.partnerType.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  })
  res.json({ items })
})
