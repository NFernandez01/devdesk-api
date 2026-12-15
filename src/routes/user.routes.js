import { Router } from "express";

import { userController } from "../controllers/user.controller.js";
import { authenticateToken } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/require-admin.middleware.js";

const router = Router();

// Todas las rutas de usuarios requieren autenticación y rol admin.
router.use(authenticateToken, requireAdmin);

/**
 * @swagger
 * /users:
 *   get:
 *     summary: List users (admin only)
 *     description: Paginated list of user accounts, newest first. The summary block counts all accounts, without filters.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           maximum: 100
 *           default: 10
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *           maxLength: 100
 *         description: Search in name and email.
 *       - in: query
 *         name: role
 *         schema:
 *           type: string
 *           enum: [user, technician, admin]
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [active, inactive]
 *     responses:
 *       200:
 *         description: Users retrieved successfully, with pagination and summary.
 *       400:
 *         description: Invalid filter or pagination value.
 *       403:
 *         description: Administrator access required.
 */
router.get("/", userController.getUsers);
router.post("/", userController.createUser);
router.patch("/:id/role", userController.updateUserRole);
router.patch("/:id/status", userController.updateUserStatus);

export default router;
