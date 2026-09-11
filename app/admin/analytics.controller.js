import asyncHandler from "express-async-handler"
import { prisma } from "../prisma.js"

// Посещаемость для дашборда: сводка Метрики (визиты) + uniqueViewsCount объектов из базы.
// Токен Метрики живёт только на бэке, фронт к API Метрики не ходит. Ответ Метрики кэшируется
// на час: дашборд открывают часто, а квота API отчётов общая на счётчик.

const METRIKA_API = "https://api-metrika.yandex.net/stat/v1/data"
const CACHE_TTL_MS = 60 * 60 * 1000
const ERROR_TTL_MS = 60 * 1000
const REQUEST_TIMEOUT_MS = 8000
const TOP_PAGES_LIMIT = 10
const POPULAR_LIMIT = 5

let cache = { at: 0, value: null }
let errorUntil = 0

const metrikaConfig = () => {
  const counterId = Number(process.env.YANDEX_METRIKA_COUNTER_ID)
  const token = (process.env.YANDEX_METRIKA_TOKEN || "").trim()
  return counterId > 0 && token ? { counterId, token } : null
}

async function metrikaQuery({ counterId, token }, params) {
  const url = new URL(METRIKA_API)
  url.search = new URLSearchParams({ ids: String(counterId), accuracy: "full", ...params }).toString()
  const res = await fetch(url, {
    headers: { Authorization: `OAuth ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Metrika ${res.status}`)
  return res.json()
}

const totals = (report) => {
  const [visits = 0, users = 0, pageviews = 0] = report.totals || []
  return { visits: Math.round(visits), users: Math.round(users), pageviews: Math.round(pageviews) }
}

async function fetchMetrika(config) {
  const summary = (date1) =>
    metrikaQuery(config, { metrics: "ym:s:visits,ym:s:users,ym:s:pageviews", date1, date2: "today" })
  const [d7, d30, pages] = await Promise.all([
    summary("6daysAgo"),
    summary("29daysAgo"),
    metrikaQuery(config, {
      metrics: "ym:pv:pageviews",
      dimensions: "ym:pv:URLPath",
      date1: "29daysAgo",
      date2: "today",
      sort: "-ym:pv:pageviews",
      limit: String(TOP_PAGES_LIMIT),
    }),
  ])
  return {
    ok: true,
    d7: totals(d7),
    d30: totals(d30),
    topPages: (pages.data || []).map((row) => ({
      path: row.dimensions?.[0]?.name || "/",
      pageviews: Math.round(row.metrics?.[0] || 0),
    })),
  }
}

// Ошибку держим минуту, а не час: дашборд не должен ждать таймаут при каждом открытии,
// но и залипать на «недоступна» после восстановления Метрики тоже не должен.
// Устаревший часовой снимок лучше, чем «недоступна» — отдаём его, если он есть.
async function metrikaCached(config) {
  if (cache.value && Date.now() - cache.at < CACHE_TTL_MS) return cache.value
  if (Date.now() < errorUntil) return cache.value || { ok: false }
  try {
    const value = await fetchMetrika(config)
    cache = { at: Date.now(), value }
    return value
  } catch (error) {
    console.error("Метрика недоступна:", error.message)
    errorUntil = Date.now() + ERROR_TTL_MS
    return cache.value || { ok: false }
  }
}

const popularOf = (model) =>
  model.findMany({
    where: { uniqueViewsCount: { gt: 0 } },
    orderBy: { uniqueViewsCount: "desc" },
    take: POPULAR_LIMIT,
    select: { id: true, title: true, uniqueViewsCount: true },
  })

const toPopular = (rows) => rows.map(({ uniqueViewsCount, ...rest }) => ({ ...rest, views: uniqueViewsCount }))

// @desc    Посещаемость: сводка Метрики и популярные объекты
// @route   GET /api/admin/stats/analytics
// @access  Admin
export const getAnalytics = asyncHandler(async (req, res) => {
  const [places, routes, services] = await Promise.all([
    popularOf(prisma.place),
    popularOf(prisma.route),
    popularOf(prisma.service),
  ])
  const popular = { places: toPopular(places), routes: toPopular(routes), services: toPopular(services) }

  const config = metrikaConfig()
  if (!config) {
    res.json({ configured: false, popular })
    return
  }
  const metrika = await metrikaCached(config)
  res.json({ configured: true, counterId: config.counterId, metrika, popular })
})
