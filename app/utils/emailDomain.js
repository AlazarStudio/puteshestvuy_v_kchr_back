// Регистрация только на российскую почту: зона .ru/.рф/.su либо российские
// сервисы на .com. Уже зарегистрированных не касается — вход идёт по логину
const ALLOWED_TLDS = new Set(["ru", "su", "рф", "xn--p1ai"])
const ALLOWED_DOMAINS = new Set(["vk.com", "yandex.com"])

const ALLOWED_EMAILS_HINT = ".ru, .рф, .su, а также vk.com и yandex.com"

export const EMAIL_DOMAIN_ERROR = `Регистрация доступна для почты в зоне ${ALLOWED_EMAILS_HINT}`

export const EMAIL_CHANGE_DOMAIN_ERROR = `Подойдёт почта в зоне ${ALLOWED_EMAILS_HINT}`

export function isAllowedEmailDomain(email) {
  if (typeof email !== "string") return false
  const at = email.lastIndexOf("@")
  if (at < 0) return false
  const domain = email.slice(at + 1).trim().toLowerCase()
  if (!domain) return false
  if (ALLOWED_DOMAINS.has(domain)) return true
  const tld = domain.slice(domain.lastIndexOf(".") + 1)
  return ALLOWED_TLDS.has(tld)
}
