// Локальные origin (dev-сервер фронта, пререндер при сборке) разрешены всегда:
// API авторизует Bearer-токеном из localStorage, cookie-сессий нет, поэтому
// страница на localhost не получает ничего, чего не получил бы любой клиент
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i

export function isLocalOrigin(origin) {
  return typeof origin === "string" && LOCAL_ORIGIN.test(origin)
}

// Разрешён ли origin: без Origin (curl, серверные вызовы) — да; в development
// или без FRONTEND_URL — все; иначе локальные и перечисленные в FRONTEND_URL
export function isOriginAllowed(origin, env = process.env) {
  if (!origin) return true
  if (env.NODE_ENV === "development" || !env.FRONTEND_URL) return true
  if (isLocalOrigin(origin)) return true
  const allowed = env.FRONTEND_URL.split(",").map((url) => url.trim())
  return allowed.includes(origin)
}
