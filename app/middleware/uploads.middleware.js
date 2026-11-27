import jwt from "jsonwebtoken"

import { isLocalOrigin } from "../utils/corsOrigin.js"

// Пока включён режим техработ, файлы /uploads доступны только «своим»:
//  - запросу с валидным JWT (админка, API, скрипты);
//  - картинке, запрошенной со страницы сайта — браузер на <img> присылает Referer,
//    а Bearer-токен тег <img> передать не умеет.
// Прямой заход по адресу файла и чужие сайты получают 403: ссылки не работают,
// содержимое каталога не листается (листинга нет и так).

const allowedOrigins = (env) =>
  (env.FRONTEND_URL || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)

function bearerIsValid(req, env) {
  const header = req.headers.authorization
  if (!header || !header.startsWith("Bearer ")) return false
  try {
    jwt.verify(header.slice(7).trim(), env.JWT_SECRET)
    return true
  } catch {
    return false
  }
}

function refererIsAllowed(req, env) {
  const referer = req.headers.referer || req.headers.referrer || ""
  if (!referer) return false
  try {
    const { origin } = new URL(referer)
    if (isLocalOrigin(origin)) return true
    return allowedOrigins(env).includes(origin)
  } catch {
    return false
  }
}

export function uploadsGuard(req, res, next) {
  if (process.env.MAINTENANCE_MODE !== "true") return next()
  if (req.method === "OPTIONS") return next()
  if (bearerIsValid(req, process.env) || refererIsAllowed(req, process.env)) return next()

  res.status(403).type("text/plain; charset=utf-8").send("Файлы временно недоступны")
}
