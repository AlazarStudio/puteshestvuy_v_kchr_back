import express from "express"
import { getHomePublic, getHomeBackground } from "./home.public.controller.js"

const router = express.Router()

router.get("/background", getHomeBackground)
router.get("/", getHomePublic)

export default router
