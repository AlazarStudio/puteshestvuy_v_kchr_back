import { hash, verify } from "argon2"
import asyncHandler from "express-async-handler"
import fs from "fs"

import { prisma } from "../prisma.js"
import { UserFields } from "../utils/user.utils.js"
import { EMAIL_CHANGE_DOMAIN_ERROR, isAllowedEmailDomain } from "../utils/emailDomain.js"
import { uploadsDir, finalizeUploadedImage, removeUploadedFile } from "../utils/imageUpload.js"

// @desc    Get user profile
// @route   GET /api/users/profile
// @access  Private
export const getUserProfile = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: {
      id: req.user.id
    },
    select: UserFields
  })

  res.json(user)
})

// @desc    Update user profile
// @route   PUT /api/users/profile
// @access  Private
export const updateUserProfile = asyncHandler(async (req, res) => {
  const { name, email, phone, password, userInformation, avatar, currentPassword, newPassword, marketingConsent } = req.body

  const updateData = {}

  if (name) updateData.name = name
  if (email) {
    // Проверяем только новую почту: старые адреса вне списка не мешают сохранять профиль
    if (email !== req.user.email && !isAllowedEmailDomain(email)) {
      res.status(400)
      throw new Error(EMAIL_CHANGE_DOMAIN_ERROR)
    }
    const existingUser = await prisma.user.findUnique({
      where: { email }
    })
    if (existingUser && existingUser.id !== req.user.id) {
      res.status(400)
      throw new Error("Email already in use")
    }
    updateData.email = email
  }
  if (typeof phone !== "undefined") {
    const cleaned = String(phone || "").trim()
    updateData.phone = cleaned ? cleaned : null
  }
  // Новый способ смены пароля: currentPassword + newPassword
  if (currentPassword || newPassword) {
    if (!currentPassword || !newPassword) {
      res.status(400)
      throw new Error("Both currentPassword and newPassword are required")
    }
    if (newPassword.length < 6) {
      res.status(400)
      throw new Error("Password must be at least 6 characters")
    }

    const existing = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { password: true }
    })

    if (!existing || !existing.password) {
      res.status(400)
      throw new Error("Не удалось проверить текущий пароль")
    }

    const isMatch = await verify(existing.password, currentPassword)
    if (!isMatch) {
      res.status(400)
      throw new Error("Неверный текущий пароль")
    }

    updateData.password = await hash(newPassword)
  } else if (password) {
    // Backward compatibility: simple password change without old password
    if (password.length < 6) {
      res.status(400)
      throw new Error("Password must be at least 6 characters")
    }
    updateData.password = await hash(password)
  }
  if (typeof marketingConsent === "boolean") {
    updateData.marketingConsent = marketingConsent
    // При отзыве согласия дата обнуляется, при выдаче — фиксируется заново
    updateData.marketingConsentAt = marketingConsent ? new Date() : null
  }
  if (typeof avatar !== "undefined") {
    updateData.avatar = avatar || null
  }
  if (userInformation) updateData.userInformation = userInformation

  const updatedUser = await prisma.user.update({
    where: {
      id: req.user.id
    },
    data: updateData,
    select: UserFields
  })

  res.json(updatedUser)
})

/** Проверка загруженного файла; при ошибке удаляет временный файл */
const ensureImageFile = (req, res) => {
  if (!req.file || !req.file.path) {
    res.status(400)
    throw new Error("Файл не загружен")
  }
  if (!req.file.mimetype.startsWith("image/")) {
    if (fs.existsSync(req.file.path)) {
      try {
        fs.unlinkSync(req.file.path)
      } catch (_) {
        /* ignore */
      }
    }
    res.status(400)
    throw new Error("Недопустимый тип файла. Разрешены только изображения.")
  }
}

// @desc    Upload user avatar (та же логика WebP, что и admin/media/upload)
// @route   POST /api/users/profile/avatar
// @access  Private
export const uploadUserAvatar = asyncHandler(async (req, res) => {
  ensureImageFile(req, res)

  const { path: inputPath, filename: originalFilename, mimetype } = req.file

  const { filename, finalMimetype } = await finalizeUploadedImage(
    inputPath,
    uploadsDir,
    originalFilename,
    mimetype
  )

  const url = `/uploads/${filename}`

  const updatedUser = await prisma.user.update({
    where: { id: req.user.id },
    data: { avatar: url },
    select: UserFields
  })

  res.status(201).json({
    ...updatedUser,
    avatarMimeType: finalMimetype
  })
})

// @desc    Upload image for authorized user (фотобанк, предложения мест)
// @route   POST /api/users/profile/media
// @access  Private
export const uploadUserMedia = asyncHandler(async (req, res) => {
  ensureImageFile(req, res)

  const { path: inputPath, filename: originalFilename, mimetype } = req.file

  const { filename, finalMimetype, size, width, height } = await finalizeUploadedImage(
    inputPath,
    uploadsDir,
    originalFilename,
    mimetype
  )

  const url = `/uploads/${filename}`

  try {
    await prisma.media.create({
      data: { filename, url, mimetype: finalMimetype, size }
    })
  } catch (error) {
    removeUploadedFile(filename)
    throw error
  }

  res.status(201).json({ url, filename, mimetype: finalMimetype, size, width, height })
})

const FAVORITE_ENTITY_TYPES = ["route", "place", "service"]
const FAVORITE_KEY_MAP = {
  route: "favoriteRouteIds",
  place: "favoritePlaceIds",
  service: "favoriteServiceIds"
}

const VISITED_ENTITY_TYPES = ["route", "place"]
const VISITED_KEY_MAP = {
  route: "visitedRouteIds",
  place: "visitedPlaceIds"
}

const ENTITY_MODEL_MAP = {
  route: "route",
  place: "place",
  service: "service"
}

const ENTITY_LABEL_MAP = {
  route: "Route",
  place: "Place",
  service: "Service"
}

// Общая механика списков идентификаторов в профиле. Избранное и посещённое
// различаются только набором допустимых типов и картой полей, поэтому
// алгоритм здесь один, а не четыре копии в четырёх ручках.
const updateUserIdList = async ({ req, res, entityTypes, keyMap, mode }) => {
  const { entityType, entityId } = req.params

  if (!entityTypes.includes(entityType)) {
    res.status(400)
    throw new Error(`Invalid entity type. Use ${entityTypes.join(", ")}`)
  }

  const key = keyMap[entityType]

  if (mode === "add") {
    const exists = await prisma[ENTITY_MODEL_MAP[entityType]].findUnique({
      where: { id: entityId }
    })
    if (!exists) {
      res.status(404)
      throw new Error(`${ENTITY_LABEL_MAP[entityType]} not found`)
    }
  }

  const current = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { [key]: true }
  })
  const ids = Array.isArray(current?.[key]) ? current[key] : []

  // Повторное добавление — не ошибка: отдаём профиль как есть
  if (mode === "add" && ids.includes(entityId)) {
    const userFull = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: UserFields
    })
    return res.json(userFull)
  }

  const nextIds =
    mode === "add" ? [...ids, entityId] : ids.filter((id) => id !== entityId)

  const updated = await prisma.user.update({
    where: { id: req.user.id },
    data: { [key]: nextIds },
    select: UserFields
  })
  res.json(updated)
}

// @desc    Get user favorites
// @route   GET /api/users/profile/favorites
// @access  Private
export const getFavorites = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: {
      favoriteRouteIds: true,
      favoritePlaceIds: true,
      favoriteServiceIds: true
    }
  })
  res.json(user || { favoriteRouteIds: [], favoritePlaceIds: [], favoriteServiceIds: [] })
})

// @desc    Get constructor place IDs
// @route   GET /api/users/constructor-points
// @access  Private
export const getConstructorPoints = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { constructorPlaceIds: true }
  })
  const placeIds = Array.isArray(user?.constructorPlaceIds) ? user.constructorPlaceIds : []
  res.json({ placeIds })
})

// @desc    Update constructor place IDs
// @route   PUT /api/users/constructor-points
// @access  Private
export const updateConstructorPoints = asyncHandler(async (req, res) => {
  const placeIds = Array.isArray(req.body?.placeIds)
    ? req.body.placeIds.filter((id) => typeof id === "string" && id)
    : []

  await prisma.user.update({
    where: { id: req.user.id },
    data: { constructorPlaceIds: placeIds }
  })

  res.json({ placeIds })
})

// @desc    Add to favorites
// @route   POST /api/users/favorites/:entityType/:entityId
// @access  Private
export const addFavorite = asyncHandler((req, res) =>
  updateUserIdList({
    req,
    res,
    entityTypes: FAVORITE_ENTITY_TYPES,
    keyMap: FAVORITE_KEY_MAP,
    mode: "add"
  })
)

// @desc    Remove from favorites
// @route   DELETE /api/users/favorites/:entityType/:entityId
// @access  Private
export const removeFavorite = asyncHandler((req, res) =>
  updateUserIdList({
    req,
    res,
    entityTypes: FAVORITE_ENTITY_TYPES,
    keyMap: FAVORITE_KEY_MAP,
    mode: "remove"
  })
)

// @desc    Отметить место или маршрут как посещённые
// @route   POST /api/users/visited/:entityType/:entityId
// @access  Private
export const addVisited = asyncHandler((req, res) =>
  updateUserIdList({
    req,
    res,
    entityTypes: VISITED_ENTITY_TYPES,
    keyMap: VISITED_KEY_MAP,
    mode: "add"
  })
)

// @desc    Снять отметку о посещении
// @route   DELETE /api/users/visited/:entityType/:entityId
// @access  Private
export const removeVisited = asyncHandler((req, res) =>
  updateUserIdList({
    req,
    res,
    entityTypes: VISITED_ENTITY_TYPES,
    keyMap: VISITED_KEY_MAP,
    mode: "remove"
  })
)

// =============== ПОЛЬЗОВАТЕЛЬСКИЕ МАРШРУТЫ ===============

// @desc    Get all user routes for current user
// @route   GET /api/users/routes
// @access  Private
export const getUserRoutes = asyncHandler(async (req, res) => {
  const routes = await prisma.userRoute.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: "desc" }
  })
  res.json(routes)
})

// @desc    Get single user route
// @route   GET /api/users/routes/:id
// @access  Private
export const getUserRouteById = asyncHandler(async (req, res) => {
  const route = await prisma.userRoute.findFirst({
    where: {
      id: req.params.id,
      userId: req.user.id
    }
  })

  if (!route) {
    res.status(404)
    throw new Error("Маршрут не найден")
  }

  res.json(route)
})

// @desc    Create new user route
// @route   POST /api/users/routes
// @access  Private
export const createUserRoute = asyncHandler(async (req, res) => {
  const { title, description, placeIds, notes, isActive } = req.body

  if (!title || typeof title !== "string" || !title.trim()) {
    res.status(400)
    throw new Error("Название маршрута обязательно")
  }

  const placeIdsArray = Array.isArray(placeIds) ? placeIds.filter(Boolean) : []

  const route = await prisma.userRoute.create({
    data: {
      userId: req.user.id,
      title: title.trim(),
      description: description || null,
      placeIds: placeIdsArray,
      notes: notes || null,
      isActive: typeof isActive === "boolean" ? isActive : true
    }
  })

  res.status(201).json(route)
})

// @desc    Update user route
// @route   PUT /api/users/routes/:id
// @access  Private
export const updateUserRoute = asyncHandler(async (req, res) => {
  const { id } = req.params
  const { title, description, placeIds, notes, isActive } = req.body

  const existing = await prisma.userRoute.findFirst({
    where: {
      id,
      userId: req.user.id
    }
  })

  if (!existing) {
    res.status(404)
    throw new Error("Маршрут не найден")
  }

  const data = {}

  if (typeof title !== "undefined") {
    if (!title || typeof title !== "string" || !title.trim()) {
      res.status(400)
      throw new Error("Название маршрута обязательно")
    }
    data.title = title.trim()
  }

  if (typeof description !== "undefined") {
    data.description = description || null
  }

  if (typeof placeIds !== "undefined") {
    data.placeIds = Array.isArray(placeIds) ? placeIds.filter(Boolean) : []
  }

  if (typeof notes !== "undefined") {
    data.notes = notes || null
  }

  if (typeof isActive !== "undefined") {
    data.isActive = !!isActive
  }

  const updated = await prisma.userRoute.update({
    where: { id: existing.id },
    data
  })

  res.json(updated)
})

// @desc    Delete user route
// @route   DELETE /api/users/routes/:id
// @access  Private
export const deleteUserRoute = asyncHandler(async (req, res) => {
  const { id } = req.params

  const existing = await prisma.userRoute.findFirst({
    where: {
      id,
      userId: req.user.id
    }
  })

  if (!existing) {
    res.status(404)
    throw new Error("Маршрут не найден")
  }

  await prisma.userRoute.delete({
    where: { id: existing.id }
  })

  res.json({ success: true })
})
