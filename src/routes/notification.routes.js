import { Router } from "express";

import { notificationController } from "../controllers/notification.controller.js";
import { authenticateToken } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(authenticateToken);

/**
 * @swagger
 * /notifications:
 *   get:
 *     summary: My notifications
 *     description: In-app notifications of the authenticated user (status changes, assignments, comments and SLA alerts of incidents they created or are assigned to; administrators also get SLA breaches and due-soon alerts of unassigned incidents), newest first.
 *     tags: [Notifications]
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
 *           maximum: 50
 *           default: 10
 *       - in: query
 *         name: unread
 *         schema:
 *           type: boolean
 *         description: Only unread notifications.
 *     responses:
 *       200:
 *         description: Notifications with pagination and the unread count.
 *       401:
 *         description: Authentication required or token invalid
 */
router.get("/", notificationController.list);

/**
 * @swagger
 * /notifications/unread-count:
 *   get:
 *     summary: Number of unread notifications
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: "{ success: true, unreadCount: number }"
 */
router.get("/unread-count", notificationController.unreadCount);

/**
 * @swagger
 * /notifications/read-all:
 *   post:
 *     summary: Mark all my notifications as read
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Number of notifications updated.
 */
router.post("/read-all", notificationController.markAllRead);

/**
 * @swagger
 * /notifications/{id}/read:
 *   patch:
 *     summary: Mark one of my notifications as read
 *     tags: [Notifications]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Marked as read.
 *       404:
 *         description: Not found (or it belongs to another user).
 */
router.patch("/:id/read", notificationController.markRead);

export default router;
