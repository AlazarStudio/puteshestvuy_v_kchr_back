import express from "express"
import multer from "multer"
import { protect, admin } from "../middleware/auth.middleware.js"
import { imageDiskStorage, MAX_IMAGE_UPLOAD_BYTES } from "../utils/imageUpload.js"

// Controllers
import {
  getRoutes,
  getRouteById,
  createRoute,
  updateRoute,
  deleteRoute,
} from "./routes.controller.js"

import {
  getPlaces,
  getPlaceById,
  createPlace,
  updatePlace,
  deletePlace,
} from "./places.controller.js"

import {
  getNews,
  getNewsById,
  createNews,
  updateNews,
  deleteNews,
} from "./news.controller.js"

import {
  getEvents,
  getEventById,
  createEvent,
  updateEvent,
  deleteEvent,
} from "./events.controller.js"

import {
  getPromotions,
  getPromotionById,
  createPromotion,
  updatePromotion,
  deletePromotion,
} from "./promotions.controller.js"

import {
  getServices,
  getServiceById,
  createService,
  updateService,
  deleteService,
} from "./services.controller.js"

import {
  getReviews,
  getReviewById,
  updateReview,
  deleteReview,
} from "./reviews.controller.js"

import {
  uploadFile,
  uploadDocument,
  uploadVideo,
  getMedia,
  deleteMedia,
} from "./media.controller.js"

import {
  getPartnerTypes,
  createPartnerType,
  updatePartnerType,
  deletePartnerType,
} from "./partner-types.controller.js"

import { getDashboardStats } from "./stats.controller.js"
import { getAnalytics } from "./analytics.controller.js"
import { getBookingRequests, updateBookingRequestStatus, updateBookingRequestVisibility } from "./bookings.controller.js"

import {
  getPlaceFilters,
  updatePlaceFilters,
  addPlaceFilterGroup,
  removePlaceFilterGroup,
  updatePlaceFilterGroupMeta,
  replaceFilterValue,
  removeFilterValue,
} from "./place-filters.controller.js"

import { getGuideDictionary, updateGuideDictionary } from "./guide-dictionary.controller.js"

import {
  getRouteFilters,
  updateRouteFilters,
  addRouteFilterGroup,
  removeRouteFilterGroup,
  updateRouteFilterGroupMeta,
  replaceRouteFilterValue,
  removeRouteFilterValue,
  updateRouteFilterDisplay,
} from "./route-filters.controller.js"

import { getRegion, updateRegion } from "./region.controller.js"
import { getFooter, updateFooter } from "./footer.controller.js"
import { getHome, updateHome } from "./home.controller.js"
import { getPage, updatePage } from "./pages.controller.js"
import {
  getUsers,
  getUserById,
  updateUserRole,
  banUser,
  unbanUser,
} from "./users.controller.js"
import {
  getSuggestions,
  getPendingCount,
  getSuggestionById,
  updateSuggestion,
  approveSuggestion,
  confirmApproveSuggestion,
  deleteSuggestion,
} from "./suggestions.controller.js"

import {
  getEventSuggestions,
  getEventSuggestionsPendingCount,
  getEventSuggestionById,
  updateEventSuggestion,
  approveEventSuggestion,
  confirmApproveEventSuggestion,
  deleteEventSuggestion,
} from "./event-suggestions.controller.js"

import {
  getGalleryPhotos,
  getGalleryPendingCount,
  updateGalleryPhoto,
  bulkUpdateGalleryPhotos,
  deleteGalleryPhoto,
} from "./gallery.controller.js"

const router = express.Router()

// Разрешённые изображения: растры → WebP (GIF и SVG без перекодирования; WebP перекодируется)
const imageMimeTypes = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/tiff',
  'image/svg+xml',
  'image/x-icon',
  'image/avif',
]

const imageFileFilter = (req, file, cb) => {
  if (imageMimeTypes.includes(file.mimetype)) {
    cb(null, true)
  } else {
    cb(new Error('Недопустимый тип файла. Разрешены только изображения.'), false)
  }
}

// Изображения: сначала на диск (как alazarstudio), затем sharp в контроллере
const uploadImage = multer({
  storage: imageDiskStorage,
  fileFilter: imageFileFilter,
  limits: { fileSize: MAX_IMAGE_UPLOAD_BYTES },
})

const docMimeTypes = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]
const docFileFilter = (req, file, cb) => {
  if (docMimeTypes.includes(file.mimetype)) {
    cb(null, true)
  } else {
    cb(new Error('Разрешены только PDF, DOC, DOCX'), false)
  }
}
const uploadDoc = multer({
  storage: multer.memoryStorage(),
  fileFilter: docFileFilter,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
})

const videoMimeTypes = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-msvideo',
  'video/x-matroska',
]
const videoFileFilter = (req, file, cb) => {
  if (videoMimeTypes.includes(file.mimetype)) {
    cb(null, true)
  } else {
    cb(new Error('Разрешены только видеофайлы: MP4, WebM, MOV, AVI, MKV'), false)
  }
}
const uploadVideoFile = multer({
  storage: multer.memoryStorage(),
  fileFilter: videoFileFilter,
  limits: { fileSize: 200 * 1024 * 1024 }, // 200MB
})

// Все роуты защищены middleware protect и admin
router.use(protect, admin)

// Stats
router.get("/stats", getDashboardStats)
router.get("/stats/analytics", getAnalytics)

// Routes (маршруты)
router.route("/routes")
  .get(getRoutes)
  .post(createRoute)

router.route("/routes/:id")
  .get(getRouteById)
  .put(updateRoute)
  .delete(deleteRoute)

// Places (места)
router.route("/places")
  .get(getPlaces)
  .post(createPlace)

router.route("/places/:id")
  .get(getPlaceById)
  .put(updatePlace)
  .delete(deletePlace)

// News (новости)
router.route("/news")
  .get(getNews)
  .post(createNews)

router.route("/news/:id")
  .get(getNewsById)
  .put(updateNews)
  .delete(deleteNews)

// Events (афиша событий)
router.get("/events", getEvents)
router.get("/events/:id", getEventById)
router.post("/events", createEvent)
router.put("/events/:id", updateEvent)
router.delete("/events/:id", deleteEvent)

// Promotions (акции и предложения партнёров)
router.get("/promotions", getPromotions)
router.get("/promotions/:id", getPromotionById)
router.post("/promotions", createPromotion)
router.put("/promotions/:id", updatePromotion)
router.delete("/promotions/:id", deletePromotion)

// Partner types (справочник типов партнёров)
router.get("/partner-types", getPartnerTypes)
router.post("/partner-types", createPartnerType)
router.patch("/partner-types/:id", updatePartnerType)
router.delete("/partner-types/:id", deletePartnerType)

// Services (услуги)
router.route("/services")
  .get(getServices)
  .post(createService)

router.route("/services/:id")
  .get(getServiceById)
  .put(updateService)
  .delete(deleteService)

// Reviews (отзывы)
router.route("/reviews")
  .get(getReviews)

router.route("/reviews/:id")
  .get(getReviewById)
  .put(updateReview)
  .delete(deleteReview)

// Media (изображения → конвертация в WebP)
router.post("/media/upload", uploadImage.single('file'), uploadFile)
router.post("/media/upload-document", uploadDoc.single('file'), uploadDocument)
router.post("/media/upload-video", uploadVideoFile.single('file'), uploadVideo)
router.get("/media", getMedia)
router.delete("/media/:id", deleteMedia)

// Place filters (конфигурация фильтров мест)
router.get("/place-filters", getPlaceFilters)
router.put("/place-filters", updatePlaceFilters)
router.post("/place-filters/add-group", addPlaceFilterGroup)
router.post("/place-filters/remove-group", removePlaceFilterGroup)
router.patch("/place-filters/group-meta", updatePlaceFilterGroupMeta)
router.post("/place-filters/replace-value", replaceFilterValue)
router.post("/place-filters/remove-value", removeFilterValue)

// Справочники гида (квалификации, языки)
router.get("/guide-dictionary", getGuideDictionary)
router.put("/guide-dictionary", updateGuideDictionary)

// Region (страница «О регионе»)
router.get("/region", getRegion)
router.put("/region", updateRegion)

// Home (главная страница)
router.get("/home", getHome)
router.put("/home", updateHome)

// Footer
router.get("/footer", getFooter)
router.put("/footer", updateFooter)

// Pages (страницы сайта: routes, places, news, services)
router.get("/pages/:pageName", getPage)
router.put("/pages/:pageName", updatePage)

// Route filters (конфигурация фильтров маршрутов)
router.get("/route-filters", getRouteFilters)
router.put("/route-filters", updateRouteFilters)
router.post("/route-filters/add-group", addRouteFilterGroup)
router.post("/route-filters/remove-group", removeRouteFilterGroup)
router.patch("/route-filters/group-meta", updateRouteFilterGroupMeta)
router.post("/route-filters/replace-value", replaceRouteFilterValue)
router.post("/route-filters/remove-value", removeRouteFilterValue)
router.patch("/route-filters/display", updateRouteFilterDisplay)

// Users (пользователи)
router.route("/users")
  .get(getUsers)

router.route("/users/:id")
  .get(getUserById)

router.put("/users/:id/role", updateUserRole)
router.put("/users/:id/ban", banUser)
router.put("/users/:id/unban", unbanUser)

// Bookings (заявки на бронирование)
router.get("/bookings", getBookingRequests)
router.patch("/bookings/:id", updateBookingRequestStatus)
router.patch("/bookings/:id/visibility", updateBookingRequestVisibility)

// Suggestions (предложения пользователей)
router.get("/suggestions/pending-count", getPendingCount)
router.get("/suggestions", getSuggestions)
router.get("/suggestions/:id", getSuggestionById)
router.put("/suggestions/:id", updateSuggestion)
router.post("/suggestions/:id/approve", approveSuggestion)
router.post("/suggestions/:id/confirm-approve", confirmApproveSuggestion)
router.delete("/suggestions/:id", deleteSuggestion)

// Event suggestions (предложения событий)
router.get("/event-suggestions/pending-count", getEventSuggestionsPendingCount)
router.get("/event-suggestions", getEventSuggestions)
router.get("/event-suggestions/:id", getEventSuggestionById)
router.put("/event-suggestions/:id", updateEventSuggestion)
router.post("/event-suggestions/:id/approve", approveEventSuggestion)
router.post("/event-suggestions/:id/confirm-approve", confirmApproveEventSuggestion)
router.delete("/event-suggestions/:id", deleteEventSuggestion)

// Gallery (фотобанк региона)
router.get("/gallery/pending-count", getGalleryPendingCount)
router.get("/gallery", getGalleryPhotos)
router.post("/gallery/bulk", bulkUpdateGalleryPhotos)
router.put("/gallery/:id", updateGalleryPhoto)
router.delete("/gallery/:id", deleteGalleryPhoto)

export default router
