import { notificationRepository } from "../repositories/notification.repository.js";
import { AppError } from "../utils/app-error.js";
import { buildPagination, parseId, parseOption, parsePagination } from "../utils/validation.js";

export const notificationService = {
  async list(userId, query = {}) {
    const pagination = parsePagination(query, { defaultLimit: 10, maxLimit: 50 });
    const unreadOnly = parseOption(query.unread, "unread", ["true", "false"]) === "true";

    const page = await notificationRepository.findPage(userId, {
      unreadOnly,
      limit: pagination.limit,
      offset: pagination.offset
    });

    return {
      data: page.data,
      pagination: buildPagination(page.total, pagination),
      unreadCount: page.unreadCount
    };
  },

  async unreadCount(userId) {
    return notificationRepository.countUnread(userId);
  },

  async markRead(userId, id) {
    const notification = await notificationRepository.markRead(
      userId,
      parseId(id, "notification ID")
    );

    // Inexistente o de otro usuario: la misma respuesta.
    if (!notification) {
      throw new AppError("Notification not found", 404, { code: "NOTIFICATION_NOT_FOUND" });
    }

    return notification;
  },

  async markAllRead(userId) {
    return notificationRepository.markAllRead(userId);
  }
};
