import { Router } from "express";

import { auditController } from "../controllers/audit.controller.js";
import { authenticateToken } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/require-admin.middleware.js";

const router = Router();

// El registro de auditoría solo lo ven los administradores.
router.use(authenticateToken, requireAdmin);

/**
 * @swagger
 * /audit-logs:
 *   get:
 *     summary: Administrative audit log (admin only)
 *     description: Append-only record of administrative actions, newest first. Each entry has who did it, what, on which user or incident, the before and after values, and the IP and user agent.
 *     tags: [Audit]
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
 *           default: 20
 *       - in: query
 *         name: action
 *         schema:
 *           type: string
 *           enum: [user.create, user.role_change, user.status_change, incident.status_change, incident.priority_change, incident.assign]
 *       - in: query
 *         name: actorId
 *         schema:
 *           type: integer
 *       - in: query
 *         name: targetType
 *         schema:
 *           type: string
 *           enum: [user, incident]
 *       - in: query
 *         name: targetId
 *         schema:
 *           type: integer
 *         description: Requires targetType.
 *       - in: query
 *         name: from
 *         schema:
 *           type: string
 *           format: date-time
 *         description: Inclusive.
 *       - in: query
 *         name: to
 *         schema:
 *           type: string
 *           format: date-time
 *         description: Exclusive.
 *     responses:
 *       200:
 *         description: Audit entries with pagination.
 *       400:
 *         description: Invalid filter.
 *       401:
 *         description: Authentication required or token invalid
 *       403:
 *         description: Administrator access required.
 */
router.get("/", auditController.list);

export default router;
