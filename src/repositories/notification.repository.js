import { pool } from "../config/database.js";

export const notificationRepository = {
  /**
   * Crea avisos para los destinatarios de un cambio en un incidente, dentro
   * de la transacción de la acción. Saca a quien hizo el cambio, los vacíos
   * y los repetidos (por ejemplo, si el creador es también el técnico).
   */
  async notifyIncident(client, { recipientIds, actorId, type, incidentId, data = {} }) {
    const recipients = [
      ...new Set(
        recipientIds
          .filter((id) => id !== null && id !== undefined)
          .map(String)
          .filter((id) => id !== String(actorId))
      )
    ];

    if (recipients.length === 0) {
      return 0;
    }

    const result = await client.query(
      `
        INSERT INTO notifications (user_id, type, incident_id, actor_name, data)
        SELECT
          recipient::BIGINT,
          $2,
          $3,
          COALESCE((SELECT name FROM users WHERE id = $4), 'Someone'),
          $5::jsonb
        FROM unnest($1::TEXT[]) AS recipient;
      `,
      [recipients, type, incidentId, actorId, JSON.stringify(data)]
    );

    return result.rowCount;
  },

  async findPage(userId, { unreadOnly = false, limit = 10, offset = 0 } = {}) {
    const unreadFilter = unreadOnly ? "AND read_at IS NULL" : "";

    const countResult = await pool.query(
      `
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE read_at IS NULL)::int AS unread
        FROM notifications
        WHERE user_id = $1;
      `,
      [userId]
    );

    const filteredTotal = unreadOnly
      ? countResult.rows[0].unread
      : countResult.rows[0].total;

    const dataResult = await pool.query(
      `
        SELECT
          notifications.id,
          notifications.type,
          notifications.incident_id,
          (SELECT title FROM incidents WHERE incidents.id = notifications.incident_id) AS incident_title,
          notifications.actor_name,
          notifications.data,
          notifications.read_at,
          notifications.created_at
        FROM notifications
        WHERE user_id = $1 ${unreadFilter}
        ORDER BY created_at DESC, id DESC
        LIMIT $2
        OFFSET $3;
      `,
      [userId, limit, offset]
    );

    return {
      data: dataResult.rows,
      total: filteredTotal,
      unreadCount: countResult.rows[0].unread
    };
  },

  async countUnread(userId) {
    const result = await pool.query(
      "SELECT COUNT(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL;",
      [userId]
    );

    return result.rows[0].unread;
  },

  /**
   * Marca una notificación como leída. Solo si es del usuario: si no existe
   * o es de otro, devuelve null (y la API responde 404 en los dos casos).
   */
  async markRead(userId, id) {
    const result = await pool.query(
      `
        UPDATE notifications
        SET read_at = COALESCE(read_at, NOW())
        WHERE id = $1 AND user_id = $2
        RETURNING id, read_at;
      `,
      [id, userId]
    );

    return result.rows[0] || null;
  },

  async markAllRead(userId) {
    const result = await pool.query(
      "UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL;",
      [userId]
    );

    return result.rowCount;
  }
};
