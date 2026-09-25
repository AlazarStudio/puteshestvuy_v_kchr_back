import { faker } from "@faker-js/faker"
import { hash, verify } from "argon2"
import { createHash, randomBytes } from "crypto"
import asyncHandler from "express-async-handler"

import { prisma } from "../prisma.js"
import { isMailerConfigured, sendMailSafe } from "../utils/mailer.js"
import { UserFields } from "../utils/user.utils.js"

import { generateToken } from "./generate-token.js"
import { allowForgotPassword } from "./reset-rate-limit.js"
import {
  clearFailedLogins,
  getLockMinutesLeft,
  registerFailedLogin
} from "./login-attempts.js"

const MAX_LOGIN_LENGTH = 100

const loginLockMessage = (minutes) =>
  `Слишком много неудачных попыток входа. Попробуйте через ${minutes} мин. или восстановите пароль`

// @desc    Auth user
// @route   POST /api/auth/login
// @access  Public
export const authUser = asyncHandler(async (req, res) => {
  const { login, password } = req.body

  // Логин — ключ счётчика в памяти: принимаем только строку разумной длины
  if (
    typeof login !== "string" ||
    typeof password !== "string" ||
    !login ||
    !password ||
    login.length > MAX_LOGIN_LENGTH
  ) {
    res.status(400)
    throw new Error("Please provide login and password")
  }

  // Пока логин заблокирован, пароль не сверяем даже верный
  const lockMinutes = getLockMinutesLeft(login)
  if (lockMinutes > 0) {
    res.status(429)
    throw new Error(loginLockMessage(lockMinutes))
  }

  // Попытку засчитываем до первого await, иначе пачка параллельных запросов
  // успеет сверить больше 5 паролей. Успешный вход счёт сбросит
  const minutes = registerFailedLogin(login)

  const user = await prisma.user.findUnique({
    where: {
      login
    }
  })

  const isValidPassword = user ? await verify(user.password, password) : false

  // Несуществующий логин считаем так же, как неверный пароль
  if (!isValidPassword) {
    res.status(minutes > 0 ? 429 : 401)
    throw new Error(minutes > 0 ? loginLockMessage(minutes) : "Неверный логин или пароль")
  }

  clearFailedLogins(login)

  if (user.isBanned) {
    res.status(403)
    throw new Error("Аккаунт заблокирован")
  }

  const token = generateToken(user.id)
  const userWithFields = await prisma.user.findUnique({
    where: { id: user.id },
    select: UserFields
  })
  res.json({
    user: userWithFields,
    token
  })
})

// @desc    Register user
// @route   POST /api/auth/register
// @access  Public
export const registerUser = asyncHandler(async (req, res) => {
  const { login, email, password, name, marketingConsent } = req.body

  if (!login || !email || !password) {
    res.status(400)
    throw new Error("Please provide login, email and password")
  }

  if (password.length < 6) {
    res.status(400)
    throw new Error("Password must be at least 6 characters")
  }

  const isHaveUser = await prisma.user.findUnique({
    where: {
      login
    }
  })

  if (isHaveUser) {
    res.status(400)
    throw new Error("User with this login already exists")
  }

  const isHaveEmail = await prisma.user.findUnique({
    where: {
      email
    }
  })

  if (isHaveEmail) {
    res.status(400)
    throw new Error("User with this email already exists")
  }

  const user = await prisma.user.create({
    data: {
      login,
      email,
      password: await hash(password),
      name: name || faker.person.fullName(),
      // Согласие на рассылку добровольное: отметка есть — фиксируем дату
      marketingConsent: marketingConsent === true,
      marketingConsentAt: marketingConsent === true ? new Date() : null
    },
    select: UserFields
  })

  const token = generateToken(user.id)
  console.log("[auth] New user registered:", user.id, user.login, user.email)

  res.status(201).json({ user, token })
})

const RESET_TTL_MS = 60 * 60 * 1000
const sha256 = (s) => createHash("sha256").update(s).digest("hex")

// Ссылка ведёт на фронт: первый origin из FRONTEND_URL, иначе основной домен
function frontendBaseUrl() {
  const first = (process.env.FRONTEND_URL || "").split(",")[0].trim()
  return (first || "https://посетикчр.рф").replace(/\/$/, "")
}

// @desc    Запрос ссылки на сброс пароля
// @route   POST /api/auth/forgot-password
// @access  Public
export const forgotPassword = asyncHandler(async (req, res) => {
  const email = String(req.body.email || "")
    .trim()
    .toLowerCase()

  if (!allowForgotPassword({ email, ip: req.ip })) {
    res.status(429)
    throw new Error("Слишком много запросов, попробуйте позже")
  }

  // Ответ одинаковый для любого email: наличие аккаунта не раскрывается
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } }
  })

  if (user) {
    if (!isMailerConfigured()) {
      console.warn("[auth] forgot-password: SMTP не настроен, письмо не отправлено")
    } else {
      const token = randomBytes(32).toString("hex")

      await prisma.user.update({
        where: { id: user.id },
        data: {
          resetPasswordTokenHash: sha256(token),
          resetPasswordExpiresAt: new Date(Date.now() + RESET_TTL_MS)
        }
      })

      const link = `${frontendBaseUrl()}/reset-password?token=${token}`

      await sendMailSafe({
        to: user.email,
        subject: "Восстановление пароля — посетикчр.рф",
        text: [
          "Здравствуйте!",
          "",
          "Вы запросили сброс пароля на сайте посетикчр.рф. Перейдите по ссылке, чтобы задать новый пароль:",
          link,
          "",
          "Ссылка действует 1 час. Если вы не запрашивали сброс, просто проигнорируйте это письмо.",
          "",
          "С уважением,",
          "Команда посетикчр.рф"
        ].join("\n"),
        html: `
          <p>Здравствуйте!</p>
          <p>Вы запросили сброс пароля на сайте посетикчр.рф. Перейдите по ссылке, чтобы задать новый пароль:</p>
          <p><a href="${link}">${link}</a></p>
          <p>Ссылка действует 1 час. Если вы не запрашивали сброс, просто проигнорируйте это письмо.</p>
          <p>С уважением,<br/>Команда посетикчр.рф</p>
        `
      })
    }
  }

  res.json({ ok: true })
})

// @desc    Смена пароля по токену из письма
// @route   POST /api/auth/reset-password
// @access  Public
export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body

  const user = await prisma.user.findFirst({
    where: {
      resetPasswordTokenHash: sha256(String(token)),
      resetPasswordExpiresAt: { gt: new Date() }
    }
  })

  if (!user) {
    res.status(400)
    throw new Error("Ссылка недействительна или устарела")
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      password: await hash(password),
      resetPasswordTokenHash: null,
      resetPasswordExpiresAt: null
    }
  })

  // Новый пароль снимает блокировку входа
  clearFailedLogins(user.login)

  res.json({ ok: true })
})
