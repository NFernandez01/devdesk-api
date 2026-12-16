import { Router } from "express";

import { slaController } from "../controllers/sla.controller.js";
import { authenticateToken } from "../middlewares/auth.middleware.js";
import { requireAdmin } from "../middlewares/require-admin.middleware.js";

const router = Router();

router.use(authenticateToken);

/**
 * @swagger
 * /sla/policies:
 *   get:
 *     summary: SLA policies
 *     description: Maximum time to first response and to resolution for each priority, in calendar minutes (not business hours).
 *     tags: [SLA]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: One policy per priority, critical first.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/SlaPolicy'
 *       401:
 *         description: Authentication required or token invalid
 */
router.get("/policies", slaController.listPolicies);

/**
 * @swagger
 * /sla/policies/{priority}:
 *   patch:
 *     summary: Update an SLA policy
 *     description: Administrators only. Applies to incidents created or re-prioritized afterwards; due dates already set do not move. The change is recorded in the audit log.
 *     tags: [SLA]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: priority
 *         required: true
 *         schema:
 *           type: string
 *           enum: [low, medium, high, critical]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [firstResponseMinutes, resolutionMinutes]
 *             properties:
 *               firstResponseMinutes:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 525600
 *                 example: 60
 *               resolutionMinutes:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 525600
 *                 description: Must be greater than or equal to firstResponseMinutes.
 *                 example: 240
 *     responses:
 *       200:
 *         description: Policy updated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/SlaPolicy'
 *       400:
 *         description: Invalid priority or times
 *       401:
 *         description: Authentication required or token invalid
 *       403:
 *         description: Administrator access required
 */
router.patch("/policies/:priority", requireAdmin, slaController.updatePolicy);

export default router;
