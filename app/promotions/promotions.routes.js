import express from "express"
import {
  getPromotionsPublic,
  getPromotionByIdOrSlugPublic,
} from "./promotions.public.controller.js"

const router = express.Router()

router.get("/", getPromotionsPublic)
router.get("/:idOrSlug", getPromotionByIdOrSlugPublic)

export default router
