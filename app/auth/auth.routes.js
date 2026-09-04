import express from "express"

import { validateRequest } from "../middleware/validation.middleware.js"
import { isAllowedEmailDomain, EMAIL_DOMAIN_ERROR } from "../utils/emailDomain.js"

import {
  authUser,
  forgotPassword,
  registerUser,
  resetPassword
} from "./auth.controller.js"

const router = express.Router()

router.route("/login").post(
  validateRequest([
    { field: "login", required: true },
    { field: "password", required: true }
  ]),
  authUser
)

router.route("/register").post(
  validateRequest([
    { field: "login", required: true, minLength: 3, maxLength: 30 },
    { field: "email", required: true, isEmail: true, custom: isAllowedEmailDomain, customError: EMAIL_DOMAIN_ERROR },
    { field: "password", required: true, minLength: 6 }
  ]),
  registerUser
)

router.route("/forgot-password").post(
  validateRequest([{ field: "email", required: true, isEmail: true }]),
  forgotPassword
)

router.route("/reset-password").post(
  validateRequest([
    { field: "token", required: true },
    { field: "password", required: true, minLength: 6 }
  ]),
  resetPassword
)

export default router
