import asyncHandler from 'express-async-handler'
import { prisma } from '../prisma.js'

const DEFAULT_DICTIONARY = {
  qualifications: [
    'Гид-экскурсовод',
    'Гид-переводчик',
    'Инструктор по водным маршрутам (сопровождающий)',
    'Инструктор по горным маршрутам (сопровождающий)',
    'Инструктор по лыжным маршрутам (сопровождающий)',
    'Инструктор по пешеходным маршрутам (сопровождающий)',
    'Инструктор по спелеологическим маршрутам (сопровождающий)',
    'Инструктор по альпинистским маршрутам (сопровождающий)',
  ],
  languages: [
    'Русский', 'Английский', 'Немецкий', 'Французский', 'Китайский', 'Турецкий', 'Арабский',
    'Карачаевский', 'Черкесский', 'Абазинский', 'Ногайский',
  ],
}

// Пустые строки и дубли выбрасываются, порядок сохраняется
function cleanList(val) {
  if (!Array.isArray(val)) return []
  const seen = new Set()
  const out = []
  for (const v of val) {
    if (typeof v !== 'string') continue
    const s = v.trim()
    if (!s || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase())
    out.push(s)
  }
  return out
}

// @desc    Справочник гида
// @route   GET /api/admin/guide-dictionary
export const getGuideDictionary = asyncHandler(async (req, res) => {
  const doc = await prisma.guideDictionary.findUnique({ where: { id: 'default' } })
  res.json(doc ? { qualifications: doc.qualifications, languages: doc.languages } : DEFAULT_DICTIONARY)
})

// @desc    Сохранить справочник целиком
// @route   PUT /api/admin/guide-dictionary
export const updateGuideDictionary = asyncHandler(async (req, res) => {
  const data = { qualifications: cleanList(req.body.qualifications), languages: cleanList(req.body.languages) }
  const doc = await prisma.guideDictionary.upsert({
    where: { id: 'default' },
    create: { id: 'default', ...data },
    update: data,
  })
  res.json({ qualifications: doc.qualifications, languages: doc.languages })
})
