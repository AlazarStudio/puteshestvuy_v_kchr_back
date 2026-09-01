import fs from "fs"
import path from "path"

import { uploadsDir } from "../app/utils/imageUpload.js"
import { RASTER_EXTS, generateVariant, getVariantPath } from "../app/uploads/variants.routes.js"

/** Ширины, которые реально нужны карточкам и детальным страницам */
const WARM_WIDTHS = [400, 1600]

async function warmImageVariants() {
  if (!fs.existsSync(uploadsDir)) {
    console.error(`Каталог не найден: ${uploadsDir}`)
    process.exit(1)
  }

  const files = fs
    .readdirSync(uploadsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => RASTER_EXTS.has(path.extname(name).toLowerCase()))

  console.log(`Найдено растровых файлов: ${files.length}; ширины: ${WARM_WIDTHS.join(", ")}`)

  let created = 0
  let skipped = 0
  let failed = 0

  for (const filename of files) {
    const sourcePath = path.join(uploadsDir, filename)

    for (const width of WARM_WIDTHS) {
      const cachePath = getVariantPath(width, filename)

      if (fs.existsSync(cachePath)) {
        skipped++
        continue
      }

      try {
        await generateVariant(sourcePath, width, cachePath)
        created++
        const before = fs.statSync(sourcePath).size
        const after = fs.statSync(cachePath).size
        console.log(
          `${filename} @${width}: ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`
        )
      } catch (error) {
        failed++
        console.warn(`Ошибка на ${filename} @${width}:`, error?.message || error)
      }
    }
  }

  console.log(`Готово. Создано: ${created}, пропущено: ${skipped}, ошибок: ${failed}`)
}

warmImageVariants().catch((error) => {
  console.error("Error:", error)
  process.exit(1)
})
