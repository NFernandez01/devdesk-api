
import { Router } from "express";

import { authController } from "../controllers/auth.controller.js";
import { authRateLimits } from "../config/rate-limits.js";
import { authenticateToken } from "../middlewares/auth.middleware.js";
import {
  limitByIp,
  limitByUser,
  rejectLockedLoginEmail
} from "../middlewares/rate-limit.middleware.js";

const router = Router();

/**
 * @swagger
 * /auth/profile:
 *   patch:
 *     summary: Update the authenticated user's profile
 *     description: Update name and email without a password, or change the password by providing the current password. Existing sessions remain active after a password change.
 *     tags: [Authentication]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             anyOf:
 *               - required: [name, email]
 *               - required: [currentPassword, newPassword]
 *             properties:
 *               name:
 *                 type: string
 *               email:
 *                 type: string
 *                 format: email
 *               currentPassword:
 *                 type: string
 *                 format: password
 *               newPassword:
 *                 type: string
 *                 format: password
 *     responses:
 *       200:
 *         description: Updated profile
 *       400:
 *         description: Invalid profile data
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Incorrect current password
 *       409:
 *         description: Email already registered or account changed concurrently
 *       429:
 *         description: Too many profile update attempts
 */
router.patch("/profile", authenticateToken, limitByUser(authRateLimits.profileByUser), authController.updateProfile);

/**
 * @swagger
 * /auth/preferences:
 *   patch:
 *     summary: Update the authenticated user's interface preferences
 *     description: Saves the interface language so it follows the user across devices.
 *     tags: [Authentication]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [locale]
 *             properties:
 *               locale:
 *                 type: string
 *                 enum: [es, en]
 *     responses:
 *       200:
 *         description: Updated user, including locale
 *       400:
 *         description: Invalid locale (code INVALID_LOCALE)
 *       401:
 *         description: Authentication required
 *       429:
 *         description: Too many preference updates
 */
router.patch("/preferences", authenticateToken, limitByUser(authRateLimits.preferencesByUser), authController.updatePreferences);

/**
 * @swagger
 * tags:
 *   name: Authentication
 *   description: User authentication and session management
 */

/**
 * @swagger
 * /auth/register:
 *   post:
 *     summary: Register a new user
 *     description: Creates a new user account. New accounts are assigned the user role automatically. A refresh token is issued through an HttpOnly cookie.
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RegisterRequest'
 *     responses:
 *       201:
 *         description: User registered successfully
 *         headers:
 *           Set-Cookie:
 *             description: HttpOnly refresh token cookie
 *             schema:
 *               type: string
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AuthResponse'
 *       400:
 *         description: Invalid registration data
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       409:
 *         description: Email is already registered
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       429:
 *         description: Too many registrations from this IP (5 per hour)
 *         headers:
 *           Retry-After:
 *             description: Seconds to wait before retrying
 *             schema:
 *               type: integer
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post(
  "/register",
  limitByIp(authRateLimits.registerByIp),
  authController.register
);

/**
 * @swagger
 * /auth/login:
 *   post:
 *     summary: Authenticate a user
 *     description: Authenticates a user and returns a JWT access token. The refresh token is issued through an HttpOnly cookie.
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/AuthRequest'
 *     responses:
 *       200:
 *         description: Login successful
 *         headers:
 *           Set-Cookie:
 *             description: HttpOnly refresh token cookie
 *             schema:
 *               type: string
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AuthResponse'
 *       400:
 *         description: Email and password are required
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: Invalid email or password
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       429:
 *         description: Too many login attempts (10 per IP or 5 failed per email every 15 minutes)
 *         headers:
 *           Retry-After:
 *             description: Seconds to wait before retrying
 *             schema:
 *               type: integer
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post(
  "/login",
  limitByIp(authRateLimits.loginByIp),
  rejectLockedLoginEmail,
  authController.login
);

/**
 * @swagger
 * /auth/refresh:
 *   post:
 *     summary: Refresh access token
 *     description: Rotates the refresh token stored in the HttpOnly cookie and returns a new JWT access token.
 *     tags: [Authentication]
 *     security:
 *       - refreshCookie: []
 *     responses:
 *       200:
 *         description: Access token refreshed successfully
 *         headers:
 *           Set-Cookie:
 *             description: Rotated HttpOnly refresh token cookie
 *             schema:
 *               type: string
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/AuthResponse'
 *       401:
 *         description: Missing, invalid, expired or reused refresh token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post("/refresh", authController.refresh);

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     summary: Logout
 *     description: Revokes the current refresh session and clears the refresh token cookie.
 *     tags: [Authentication]
 *     security:
 *       - refreshCookie: []
 *     responses:
 *       200:
 *         description: Logout successful. The refresh cookie is cleared.
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post("/logout", authController.logout);

export default router;
