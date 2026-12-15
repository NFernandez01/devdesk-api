import { notificationService } from "../services/notification.service.js";

// Todas las operaciones usan req.user.id: nadie puede leer ni marcar
// notificaciones de otra persona.
export const notificationController = {
  async list(req, res, next) {
    try {
      const result = await notificationService.list(req.user.id, req.query);

      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  },

  async unreadCount(req, res, next) {
    try {
      const unreadCount = await notificationService.unreadCount(req.user.id);

      res.status(200).json({ success: true, unreadCount });
    } catch (error) {
      next(error);
    }
  },

  async markRead(req, res, next) {
    try {
      const data = await notificationService.markRead(req.user.id, req.params.id);

      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async markAllRead(req, res, next) {
    try {
      const updated = await notificationService.markAllRead(req.user.id);

      res.status(200).json({ success: true, updated });
    } catch (error) {
      next(error);
    }
  }
};
