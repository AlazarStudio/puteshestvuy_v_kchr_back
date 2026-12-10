import fs from "fs"
import path from "path"
import multer from "multer"
import sharp from "sharp"

export const uploadsDir = path.join(process.cwd(), "uploads")

/** Входящий файл до sharp (камеры часто отдают 15–25+ MB JPEG) */
export const MAX_IMAGE_UPLOAD_BYTES = 40 * 1024 * 1024

/** Как в alazarstudio: даунскейл очень больших изображений перед WebP */
export const MAX_IMAGE_DIMENSION = 2560
export const WEBP_QUALITY = 78
// effort 6 — самый медленный режим кодирования WebP: пачка загрузок занимала
// CPU на минуты (sharp держал пул libuv, админка и API ждали). effort 4 —
// дефолт sharp: кодирует заметно быстрее, качество и размер почти те же.
export const WEBP_EFFORT = 4

/**
 * Сколько конвейеров sharp разрешено запускать одновременно. На проде 1 vCPU:
 * поэтому не больше двух конвейеров разом, и каждому — по одному потоку libvips
 * (VIPS_CONCURRENCY=1 в drop-in юнита).
 */
const SHARP_CONCURRENCY = 2

/**
 * Маленький FIFO-семафор без внешних зависимостей: лишние задачи ждут очереди,
 * слот освобождается в finally — в том числе если задача упала с ошибкой.
 */
function createSemaphore(limit) {
  let active = 0
  const waiting = []

  const pump = () => {
    if (active >= limit || waiting.length === 0) return
    const { task, resolve, reject } = waiting.shift()
    active += 1
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => {
        active -= 1
        pump()
      })
  }

  return (task) =>
    new Promise((resolve, reject) => {
      waiting.push({ task, resolve, reject })
      pump()
    })
}

/** Очередь тяжёлой обработки: одновременно не больше SHARP_CONCURRENCY конвейеров. */
const runWithSharpSlot = createSemaphore(SHARP_CONCURRENCY)

export const imageDiskStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true })
      }
      cb(null, uploadsDir)
    } catch (e) {
      cb(e)
    }
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase()
    const safeExt = ext && ext.length <= 12 ? ext : ""
    const finalExt = safeExt || ".bin"
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${finalExt}`)
  },
})

async function convertImageFileToWebp(inputPath, outputPath) {
  // Весь конвейер идёт через семафор: пачка загрузок не занимает CPU целиком.
  return runWithSharpSlot(async () => {
    const meta = await sharp(inputPath).metadata()
    let pipeline = sharp(inputPath).rotate()
    const w = meta.width || 0
    const h = meta.height || 0
    if (w > MAX_IMAGE_DIMENSION || h > MAX_IMAGE_DIMENSION) {
      pipeline = pipeline.resize(MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION, {
        fit: "inside",
        withoutEnlargement: true,
      })
    }
    return pipeline.webp({ quality: WEBP_QUALITY, effort: WEBP_EFFORT }).toFile(outputPath)
  })
}

/** Размеры изображения; при ошибке (например, SVG без явных размеров) — null */
async function readImageSize(filePath) {
  try {
    const meta = await sharp(filePath).metadata()
    return { width: meta.width ?? null, height: meta.height ?? null }
  } catch (_) {
    return { width: null, height: null }
  }
}

/** Удаление файла из uploads по имени. basename — защита от выхода за каталог. */
export function removeUploadedFile(filename) {
  if (!filename) return
  const filePath = path.join(uploadsDir, path.basename(String(filename)))
  if (fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath)
    } catch (_) {
      /* ignore */
    }
  }
}

/**
 * Обработка загруженного на диск изображения: растры (включая WebP) → rotate/resize/WebP;
 * SVG и GIF без перекодирования; при ошибке sharp — оставляем оригинал.
 *
 * @param {string} inputPath — абсолютный путь к временному файлу
 * @param {string} uploadsDirAbs — абсолютный каталог uploads
 * @param {string} originalFilename — имя файла (basename), как выдал multer
 * @param {string} mimetype
 * @returns {Promise<{ filename: string, finalMimetype: string, size: number, width: number|null, height: number|null }>}
 */
export async function finalizeUploadedImage(
  inputPath,
  uploadsDirAbs,
  originalFilename,
  mimetype
) {
  const fileExt = path.extname(originalFilename || "").toLowerCase()
  const basename = path.basename(originalFilename || "")

  if (mimetype === "image/svg+xml") {
    const stat = fs.statSync(inputPath)
    const { width, height } = await readImageSize(inputPath)
    return { filename: basename, finalMimetype: mimetype, size: stat.size, width, height }
  }
  if (mimetype === "image/gif" || fileExt === ".gif") {
    const stat = fs.statSync(inputPath)
    const { width, height } = await readImageSize(inputPath)
    return { filename: basename, finalMimetype: mimetype, size: stat.size, width, height }
  }

  const parsed = path.parse(originalFilename || "file")
  const webpFilename = `${parsed.name || "file"}.webp`
  const webpPath = path.join(uploadsDirAbs, webpFilename)
  // Если вход уже .webp, путь назначения совпадает с входом — пишем во временный файл
  const sameAsInput = path.resolve(inputPath) === path.resolve(webpPath)
  const writePath = sameAsInput
    ? path.join(uploadsDirAbs, `${parsed.name || "file"}.webp.tmp`)
    : webpPath

  try {
    const info = await convertImageFileToWebp(inputPath, writePath)
    // Удаляем оригинал best-effort: на Windows файл может быть заблокирован антивирусом
    // try {
      // fs.unlinkSync(inputPath)
    // } catch (_) {
      /* ignore — оригинал останется на диске, но отдаём WebP */
    // }
    // if (sameAsInput) {
    //   fs.renameSync(writePath, webpPath)
    // }
    fs.unlinkSync(inputPath)
    if (sameAsInput) {
      fs.renameSync(writePath, webpPath)
    }
    const stats = fs.statSync(webpPath)
    return {
      filename: webpFilename,
      finalMimetype: "image/webp",
      size: stats.size,
      width: info?.width ?? null,
      height: info?.height ?? null,
    }
  } catch (error) {
    if (fs.existsSync(writePath)) {
      try {
        fs.unlinkSync(writePath)
      } catch (_) {
        /* ignore */
      }
    }
    console.warn("Image conversion skipped, keeping original file:", error?.message || error)
    const stat = fs.statSync(inputPath)
    const { width, height } = await readImageSize(inputPath)
    return { filename: basename, finalMimetype: mimetype, size: stat.size, width, height }
  }
}
