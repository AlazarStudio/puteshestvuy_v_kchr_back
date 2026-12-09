import express from "express"
import { getPartnerTypesPublic } from "./partner-types.public.controller.js"

const router = express.Router()

router.get("/", getPartnerTypesPublic)

export default router
