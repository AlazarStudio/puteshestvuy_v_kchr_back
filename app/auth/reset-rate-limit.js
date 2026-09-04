// Простой ограничитель в памяти процесса: сброс пароля рассылает письма,
// без него один адрес можно завалить. Окно 15 минут
const WINDOW_MS = 15 * 60 * 1000
const LIMITS = { email: 3, ip: 10 }
const buckets = new Map()

function hit(key, limit) {
  const now = Date.now()
  const list = (buckets.get(key) || []).filter((t) => now - t < WINDOW_MS)
  if (list.length >= limit) {
    buckets.set(key, list)
    return false
  }
  list.push(now)
  buckets.set(key, list)
  return true
}

export function allowForgotPassword({ email, ip }) {
  return hit(`email:${email}`, LIMITS.email) && hit(`ip:${ip}`, LIMITS.ip)
}
