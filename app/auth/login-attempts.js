// Блокировка входа после серии неудачных попыток (мера УПД.6 приказа ФСТЭК №21):
// 5 неудач подряд — вход по этому логину закрыт на 15 минут. Счётчик в памяти
// процесса, как reset-rate-limit.js: потеря при перезапуске для 15 минут некритична
const MAX_FAILS = 5
const LOCK_MS = 15 * 60 * 1000
const PRUNE_THRESHOLD = 1000
const PRUNE_INTERVAL_MS = 60 * 1000
const attempts = new Map()
let lastPruneAt = 0

function isStale(entry, now) {
  if (entry.lockedUntil) return entry.lockedUntil <= now
  return now - entry.firstAt >= LOCK_MS
}

function minutesLeft(entry, now) {
  if (!entry.lockedUntil || entry.lockedUntil <= now) return 0
  return Math.ceil((entry.lockedUntil - now) / 60000)
}

function prune(now) {
  if (attempts.size < PRUNE_THRESHOLD || now - lastPruneAt < PRUNE_INTERVAL_MS) return
  lastPruneAt = now
  for (const [key, entry] of attempts) {
    if (isStale(entry, now)) attempts.delete(key)
  }
}

export function getLockMinutesLeft(login) {
  const key = String(login)
  const now = Date.now()
  const entry = attempts.get(key)
  if (!entry) return 0
  if (isStale(entry, now)) {
    attempts.delete(key)
    return 0
  }
  return minutesLeft(entry, now)
}

export function registerFailedLogin(login) {
  const key = String(login)
  const now = Date.now()
  let entry = attempts.get(key)
  if (!entry || isStale(entry, now)) {
    prune(now)
    entry = { fails: 0, firstAt: now, lockedUntil: 0 }
    attempts.set(key, entry)
  }
  entry.fails += 1
  if (entry.fails >= MAX_FAILS) entry.lockedUntil = now + LOCK_MS
  return minutesLeft(entry, now)
}

export function clearFailedLogins(login) {
  attempts.delete(String(login))
}
