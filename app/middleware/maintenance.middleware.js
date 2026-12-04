import jwt from "jsonwebtoken"

// Технические работы: API закрыт для всех, кроме авторизованных.
// Включается MAINTENANCE_MODE=true в .env. Открытыми остаются только вход
// (/api/auth/login) и статика /uploads — картинки грузятся тегами <img>,
// которые не умеют передавать Bearer-токен.
// Без токена отвечаем 503 (заглушка), с протухшим токеном — 401, чтобы фронт
// сбросил сессию и остался на плашке.

const LOGIN_PATH = "/api/auth/login"
// Фон плашки техработ: её видит гость, значит и картинку он должен получить без токена
const PUBLIC_GET_PATHS = new Set(["/api/home/background"])

function tokenFrom(req) {
  const header = req.headers.authorization
  if (!header || !header.startsWith("Bearer ")) return null
  const token = header.slice(7).trim()
  return token || null
}

export function maintenance(req, res, next) {
  if (process.env.MAINTENANCE_MODE !== "true") return next()

  // CORS-префлайт и статика (/uploads, robots.txt) — не здесь
  if (req.method === "OPTIONS") return next()
  if (!req.path.startsWith("/api")) return next()

  // Вход нужен, чтобы администратор мог авторизоваться и продолжить работу
  const path = req.path.replace(/\/+$/, "")
  if (req.method === "POST" && path === LOGIN_PATH) return next()
  if (req.method === "GET" && PUBLIC_GET_PATHS.has(path)) return next()

  const token = tokenFrom(req)
  if (!token) {
    res.status(503).json({
      maintenance: true,
      message: "Ведутся технические работы. Сайт скоро вернётся.",
    })
    return
  }

  try {
    jwt.verify(token, process.env.JWT_SECRET)
    return next()
  } catch {
    res.status(401).json({ maintenance: true, message: "Сессия истекла, войдите заново" })
  }
}
