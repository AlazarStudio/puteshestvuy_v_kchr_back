import express from "express"
import fs from "fs"
import path from "path"
import sharp from "sharp"

import { uploadsDir, WEBP_QUALITY } from "../utils/imageUpload.js"

/** Ширины, под которые отдаём варианты: GET /uploads/_v/{w}/{filename} */
export const VARIANT_WIDTHS = [400, 800, 1600, 2400]

/** Растровые исходники, которые пережимаем в WebP */
export const RASTER_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"])

/** Векторные и анимированные — отдаём оригинал как есть */
const PASSTHROUGH_TYPES = { ".svg": "image/svg+xml", ".gif": "image/gif" }

/** Дисковый кэш вариантов: uploads/_v/{w}/{filename}.webp */
export const variantsDir = path.join(uploadsDir, "_v")

/** On-demand генерация: скорость важнее пары процентов размера (в загрузке effort 4) */
const VARIANT_WEBP_EFFORT = 4

/** Имена файлов уникальны по timestamp, значит содержимое неизменно */
const IMMUTABLE_CACHE = "public, max-age=2592000, immutable"

/** Генерации, идущие прямо сейчас: ключ — путь к файлу кэша */
const inFlight = new Map()

/** Абсолютный путь к файлу кэша для варианта */
export function getVariantPath(width, filename) {
  return path.join(variantsDir, String(width), `${path.basename(filename)}.webp`)
}

/**
 * Сгенерировать вариант шириной width и положить в cacheAbsPath.
 * Пишем во временный файл и переименовываем — параллельные читатели
 * никогда не увидят недописанный webp.
 */
export async function generateVariant(sourceAbsPath, width, cacheAbsPath) {
  fs.mkdirSync(path.dirname(cacheAbsPath), { recursive: true })
  const tmpPath = `${cacheAbsPath}.${process.pid}-${Date.now()}.tmp`

  try {
    await sharp(sourceAbsPath)
      .rotate()
      .resize({ width, fit: "inside", withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY, effort: VARIANT_WEBP_EFFORT })
      .toFile(tmpPath)
    fs.renameSync(tmpPath, cacheAbsPath)
  } catch (error) {
    try {
      fs.unlinkSync(tmpPath)
    } catch (_) {
      /* ignore */
    }
    throw error
  }

  return cacheAbsPath
}

const router = express.Router()

// GET /uploads/_v/:width/:filename → webp нужной ширины (с дисковым кэшем)
router.get("/:width/:filename", async (req, res) => {
  const width = Number(req.params.width)
  if (!VARIANT_WIDTHS.includes(width)) return res.status(404).end()

  // basename — защита от выхода за каталог uploads
  const filename = path.basename(String(req.params.filename || ""))
  if (!filename || filename === "." || filename === "..") return res.status(404).end()

  const ext = path.extname(filename).toLowerCase()
  const sourcePath = path.join(uploadsDir, filename)
  if (!fs.existsSync(sourcePath)) return res.status(404).end()

  // SVG и GIF пережимать нечем — отдаём оригинал с его типом
  if (PASSTHROUGH_TYPES[ext]) {
    res.type(PASSTHROUGH_TYPES[ext])
    res.setHeader("Cache-Control", IMMUTABLE_CACHE)
    return res.sendFile(sourcePath)
  }

  if (!RASTER_EXTS.has(ext)) return res.status(404).end()

  const cachePath = getVariantPath(width, filename)

  if (!fs.existsSync(cachePath)) {
    try {
      let task = inFlight.get(cachePath)
      if (!task) {
        task = generateVariant(sourcePath, width, cachePath).finally(() =>
          inFlight.delete(cachePath)
        )
        inFlight.set(cachePath, task)
      }
      await task
    } catch (error) {
      // Битый файл или неподдерживаемый формат — отдаём оригинал, чтобы картинка не пропала
      console.warn(
        `Не удалось сгенерировать вариант ${width}px для ${filename}:`,
        error?.message || error
      )
      return res.sendFile(sourcePath)
    }
  }

  res.type("image/webp")
  res.setHeader("Cache-Control", IMMUTABLE_CACHE)
  return res.sendFile(cachePath)
})

export default router
