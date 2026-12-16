import { pool } from "../config/database.js";
import { auditLogRepository } from "./audit-log.repository.js";

const SELECT_POLICY = `
  id,
  priority,
  first_response_minutes,
  resolution_minutes,
  updated_at
`;

export const slaPolicyRepository = {
  async findAll() {
    const result = await pool.query(
      `
        SELECT ${SELECT_POLICY}
        FROM sla_policies
        ORDER BY CASE priority
          WHEN 'critical' THEN 1
          WHEN 'high' THEN 2
          WHEN 'medium' THEN 3
          ELSE 4
        END;
      `
    );

    return result.rows;
  },

  /**
   * Cambia los tiempos de una prioridad y lo registra en la auditoría, en
   * la misma transacción. Devuelve null si la prioridad no tiene política.
   */
  async update(priority, { firstResponseMinutes, resolutionMinutes }, audit) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const current = await client.query(
        `SELECT ${SELECT_POLICY} FROM sla_policies WHERE priority = $1 FOR UPDATE;`,
        [priority]
      );

      const previous = current.rows[0];

      if (!previous) {
        await client.query("ROLLBACK");
        return null;
      }

      const result = await client.query(
        `
          UPDATE sla_policies
          SET
            first_response_minutes = $1,
            resolution_minutes = $2,
            updated_at = NOW()
          WHERE priority = $3
          RETURNING ${SELECT_POLICY};
        `,
        [firstResponseMinutes, resolutionMinutes, priority]
      );

      const changed =
        previous.first_response_minutes !== firstResponseMinutes ||
        previous.resolution_minutes !== resolutionMinutes;

      if (audit && changed) {
        await auditLogRepository.record(client, audit, {
          action: "sla.policy_update",
          targetType: "sla_policy",
          targetId: previous.id,
          details: {
            priority,
            from: {
              firstResponseMinutes: previous.first_response_minutes,
              resolutionMinutes: previous.resolution_minutes
            },
            to: { firstResponseMinutes, resolutionMinutes }
          }
        });
      }

      await client.query("COMMIT");

      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
};
