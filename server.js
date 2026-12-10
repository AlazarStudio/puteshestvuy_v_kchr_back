import dotenv from "dotenv"
import express from "express"
import compression from "compression"
import morgan from "morgan"
import path from "path"
import cors from "cors"
import cookieParser from "cookie-parser"

import fs from "fs"
import http from "http"
import https from "https"

import { errorHandler, notFound } from "./app/middleware/error.middleware.js"
import { maintenance } from "./app/middleware/maintenance.middleware.js"
import { uploadsGuard } from "./app/middleware/uploads.middleware.js"
import { prisma } from "./app/prisma.js"

import authRoutes from "./app/auth/auth.routes.js"
import userRoutes from "./app/user/user.routes.js"
import adminRoutes from "./app/admin/admin.routes.js"
import placesPublicRoutes from "./app/places/places.routes.js"
import routesPublicRoutes from "./app/routes/routes.routes.js"
import servicesPublicRoutes from "./app/services/services.routes.js"
import bookingsPublicRoutes from "./app/bookings/bookings.routes.js"
import newsPublicRoutes from "./app/news/news.routes.js"
import eventsPublicRoutes from "./app/events/events.routes.js"
import promotionsPublicRoutes from "./app/promotions/promotions.routes.js"
import partnerTypesPublicRoutes from "./app/promotions/partner-types.routes.js"
import mapPublicRoutes from "./app/map/map.routes.js"
import regionPublicRoutes from "./app/region/region.routes.js"
import footerPublicRoutes from "./app/footer/footer.routes.js"
import homePublicRoutes from "./app/home/home.routes.js"
import pagesPublicRoutes from "./app/pages/pages.routes.js"
import suggestionsRoutes from "./app/suggestions/suggestions.routes.js"
import galleryRoutes from "./app/gallery/gallery.routes.js"
import uploadVariantsRoutes from "./app/uploads/variants.routes.js"
import { isOriginAllowed } from "./app/utils/corsOrigin.js"

dotenv.config()

const app = express()

// Настройка CORS с поддержкой credentials
const corsOptions = {
  origin: function (origin, callback) {
    if (isOriginAllowed(origin)) {
      callback(null, true)
    } else {
      callback(new Error('Not allowed by CORS'))
    }
  },
  credentials: true,
  optionsSuccessStatus: 200,
}

app.use(cors(corsOptions))

const isDev = process.env.NODE_ENV === "dev" || process.env.NODE_ENV === "development"
const isProd = process.env.NODE_ENV === "production"

async function main() {
  if (isDev) app.use(morgan("dev"))

  // Сжатие ответов (gzip) — должно идти одним из первых, чтобы сжимать все ответы ниже
  app.use(compression())

  // Cookie parser должен быть ДО роутов, чтобы cookies были доступны в middleware
  app.use(cookieParser())
  app.use(express.json({ limit: "10mb" }))

  const __dirname = path.resolve()

  // Технический хост (API + файлы /uploads) не должен индексироваться поисковиками.
  // Главное — закрыть /uploads от поиска по картинкам: боты проверяют robots.txt
  // именно хоста самой картинки, а не хоста сайта.
  app.get("/robots.txt", (req, res) => {
    res.type("text/plain").send("User-agent: *\nDisallow: /\n")
  })

  // Пока идут техработы, файлы отдаём только страницам сайта и запросам с токеном
  app.use("/uploads", uploadsGuard)

  // Уменьшенные версии картинок по требованию — строго ДО статики, иначе её перехватит express.static
  app.use("/uploads/_v", uploadVariantsRoutes)
  app.use(
    "/uploads",
    express.static(path.join(__dirname, "/uploads/"), { maxAge: "30d", immutable: true })
  )

  // Техработы: пока включён MAINTENANCE_MODE, API отвечает только авторизованным
  app.use(maintenance)

  app.use("/api/auth", authRoutes)
  app.use("/api/users", userRoutes)
  app.use("/api/admin", adminRoutes)
  app.use("/api/places", placesPublicRoutes)
  app.use("/api/routes", routesPublicRoutes)
  app.use("/api/services", servicesPublicRoutes)
  app.use("/api/bookings", bookingsPublicRoutes)
  app.use("/api/news", newsPublicRoutes)
  app.use("/api/events", eventsPublicRoutes)
  app.use("/api/promotions", promotionsPublicRoutes)
  app.use("/api/partner-types", partnerTypesPublicRoutes)
  app.use("/api/map-objects", mapPublicRoutes)
  app.use("/api/region", regionPublicRoutes)
  app.use("/api/footer", footerPublicRoutes)
  app.use("/api/home", homePublicRoutes)
  app.use("/api/pages", pagesPublicRoutes)
  app.use("/api/suggestions", suggestionsRoutes)
  app.use("/api/gallery", galleryRoutes)

  app.use(notFound)
  app.use(errorHandler)

  // Когда перед приложением стоит TLS-терминирующий обратный прокси (Caddy/nginx),
  // Node слушает обычный HTTP на внутреннем порту, а прокси держит HTTPS/HTTP2/HTTP3.
  const behindProxy = process.env.BEHIND_PROXY === "true"
  if (behindProxy) app.set("trust proxy", true)

  const PORT = process.env.PORT ? Number(process.env.PORT) : (isProd ? 443 : 4000)

  let server
  let startListening

  if (isProd && !behindProxy) {
    // SSL terminates in Node (direct, без прокси)
    let sslOptions
    try {
      sslOptions = {
        key: fs.readFileSync(process.env.SERVER_KEY),
        cert: fs.readFileSync(process.env.SERVER_CERT),
        ca: fs.readFileSync(process.env.SERVER_CA),
      }
    } catch (err) {
      console.error("SSL files read error. Please check the paths in environment variables.")
      throw err
    }

    server = https.createServer(sslOptions, app)
    startListening = () =>
      server.listen(PORT, () => {
        console.log(`HTTPS Server running in ${process.env.NODE_ENV} on port ${PORT}`)
      })
  } else {
    // dev, либо prod за обратным прокси → HTTP
    const HOST = process.env.HOST || (behindProxy ? "127.0.0.1" : "0.0.0.0")
    server = http.createServer(app)
    startListening = () =>
      server.listen(PORT, HOST, () => {
        console.log(`HTTP Server running in ${process.env.NODE_ENV} on ${HOST}:${PORT}`)
      })
  }

  // Keep-alive: Caddy держит upstream-соединения дольше дефолтных 5 с Node, и запрос может
  // уйти в уже закрываемый сокет — получаем RST (в логе Caddy пачка "read: connection reset
  // by peer", 10.12). headersTimeout обязан быть больше keepAliveTimeout.
  server.keepAliveTimeout = 65000
  server.headersTimeout = 66000

  startListening()

  // Graceful shutdown
  const shutdown = async (signal) => {
    console.log(`${signal} signal received: closing server`)
    server.close(async () => {
      await prisma.$disconnect()
      console.log("Server closed")
      process.exit(0)
    })
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"))
  process.on("SIGINT", () => shutdown("SIGINT"))
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
