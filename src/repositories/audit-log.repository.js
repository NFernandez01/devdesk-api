import { pool } from "../config/database.js";

export const AUDIT_ACTIONS = [
  "user.create",
  "user.role_change",
  "user.status_change",
  "incident.status_change",
  "incident.priority_change",
  "incident.assign",
  "sla.policy_update"
];

export const auditLogRepository = {
  /**
   * Guarda un registro. Recibe el cliente de la transacción de la acción:
   * si la acción falla y se hace ROLLBACK, el registro tampoco queda; si el
   * registro falla, la acción tampoco se aplica.
   */
  async record(client, context, { action, targetType, targetId, details = {} }) {
    await client.query(
      `
        INSERT INTO audit_logs (
          actor_id,
          actor_name,
          action,
          target_type,
          target_id,
          details,
          ip_address,
          user_agent
        )
        VALUES (
          $1,
          COALESCE((SELECT name FROM users WHERE id = $1), 'Unknown user'),
          $2, $3, $4, $5::jsonb, $6, $7
        );
      `,
      [
        context.actorId,
        action,
        targetType,
        targetId,
        JSON.stringify(details),
        context.ip ?? null,
        context.userAgent ?? null
      ]
    );
  },

  async findPage(filters = {}) {
    const conditions = [];
    const values = [];

    const add = (sql, value) => {
      values.push(value);
      conditions.push(sql.replaceAll("?", `$${values.length}`));
    };

    if (filters.action) {
      add("action = ?", filters.action);
    }

    if (filters.actorId) {
      add("actor_id = ?", filters.actorId);
    }

    if (filters.targetType) {
      add("target_type = ?", filters.targetType);
    }

    if (filters.targetId) {
      add("target_id = ?", filters.targetId);
    }

    if (filters.from) {
      add("created_at >= ?", filters.from);
    }

    if (filters.to) {
      add("created_at < ?", filters.to);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM audit_logs ${whereClause};`,
      values
    );

    // target_label: nombre actual del usuario o título del incidente, para
    // mostrar en la pantalla (si ya no existe, queda null).
    const dataResult = await pool.query(
      `
        SELECT
          audit_logs.id,
          audit_logs.actor_id,
          audit_logs.actor_name,
          audit_logs.action,
          audit_logs.target_type,
          audit_logs.target_id,
          audit_logs.details,
          audit_logs.ip_address,
          audit_logs.user_agent,
          audit_logs.created_at,
          CASE audit_logs.target_type
            WHEN 'user' THEN (SELECT name FROM users WHERE users.id = audit_logs.target_id)
            WHEN 'incident' THEN (SELECT title FROM incidents WHERE incidents.id = audit_logs.target_id)
          END AS target_label
        FROM audit_logs
        ${whereClause}
        ORDER BY created_at DESC, id DESC
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2};
      `,
      [...values, filters.limit ?? 20, filters.offset ?? 0]
    );

    return {
      data: dataResult.rows,
      total: countResult.rows[0].total
    };
  }
};
