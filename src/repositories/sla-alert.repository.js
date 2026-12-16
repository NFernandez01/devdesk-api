import { pool } from "../config/database.js";
import { slaSql } from "../utils/sla.js";

// Llave del candado de Postgres que evita dos barridos a la vez (por
// ejemplo, dos instancias de la Lambda): el segundo no espera, se saltea.
const SWEEP_LOCK_KEY = 74_210_001;

// Nombre que figura como autor de los avisos automáticos.
const SYSTEM_ACTOR = "DevDesk SLA";

const LEVEL_SQL = (pending, due, warnAt) => `
  CASE
    WHEN NOT (${pending}) THEN NULL
    WHEN NOW() > i.${due} THEN 'breached'
    WHEN NOW() >= ${warnAt(due)} THEN 'warning'
  END
`;

export const slaAlertRepository = {
  /**
   * Busca objetivos de SLA que pasaron a "por vencer" o "vencido" desde la
   * última vez, marca el nivel alcanzado y avisa, todo en una transacción:
   *
   * - Por vencer: al técnico asignado; sin técnico, a los administradores.
   * - Vencido: al técnico asignado y a los administradores.
   *
   * Cada nivel se avisa una sola vez por objetivo. Si un objetivo vence sin
   * haber pasado por "por vencer" (barrido tardío), solo se avisa el vencido.
   *
   * Devuelve la cantidad de avisos creados, o null si otro barrido estaba
   * en curso.
   */
  async sweep() {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const lock = await client.query("SELECT pg_try_advisory_xact_lock($1) AS acquired;", [SWEEP_LOCK_KEY]);

      if (!lock.rows[0].acquired) {
        await client.query("ROLLBACK");
        return null;
      }

      const sla = slaSql("i.");

      const firstResponseLevel = LEVEL_SQL("i.first_responded_at IS NULL", "first_response_due_at", sla.warnAt);
      const resolutionLevel = LEVEL_SQL("TRUE", "resolution_due_at", sla.warnAt);

      // Un nivel es nuevo si no se avisó nada o se avisó "warning" y ahora
      // está vencido.
      const isNew = (level, column) =>
        `(${level} IS NOT NULL AND (i.${column} IS NULL OR (i.${column} = 'warning' AND ${level} = 'breached')))`;

      const changed = await client.query(
        `
          WITH levels AS (
            SELECT
              i.id,
              ${firstResponseLevel} AS first_response_level,
              ${resolutionLevel} AS resolution_level
            FROM incidents i
            WHERE ${sla.active}
          ),
          alerts AS (
            SELECT
              l.id,
              CASE WHEN ${isNew("l.first_response_level", "first_response_alert")}
                THEN l.first_response_level END AS first_response_new,
              CASE WHEN ${isNew("l.resolution_level", "resolution_alert")}
                THEN l.resolution_level END AS resolution_new
            FROM levels l
            INNER JOIN incidents i ON i.id = l.id
          )
          UPDATE incidents i
          SET
            first_response_alert = COALESCE(a.first_response_new, i.first_response_alert),
            resolution_alert = COALESCE(a.resolution_new, i.resolution_alert)
          FROM alerts a
          WHERE i.id = a.id
            AND (a.first_response_new IS NOT NULL OR a.resolution_new IS NOT NULL)
          RETURNING
            i.id,
            i.assigned_to,
            i.first_response_due_at,
            i.resolution_due_at,
            a.first_response_new,
            a.resolution_new;
        `
      );

      if (changed.rows.length === 0) {
        await client.query("COMMIT");
        return 0;
      }

      const admins = await client.query(
        "SELECT id FROM users WHERE role = 'admin' AND is_active = TRUE;"
      );

      const adminIds = admins.rows.map((row) => String(row.id));

      const userIds = [];
      const types = [];
      const incidentIds = [];
      const payloads = [];

      for (const row of changed.rows) {
        const targets = [
          ["first_response", row.first_response_new, row.first_response_due_at],
          ["resolution", row.resolution_new, row.resolution_due_at]
        ];

        for (const [target, level, dueAt] of targets) {
          if (!level) continue;

          const assigned = row.assigned_to === null ? [] : [String(row.assigned_to)];
          const recipients = level === "breached" || assigned.length === 0
            ? [...assigned, ...adminIds]
            : assigned;

          for (const userId of new Set(recipients)) {
            userIds.push(userId);
            types.push(level === "breached" ? "incident.sla_breached" : "incident.sla_warning");
            incidentIds.push(String(row.id));
            payloads.push(JSON.stringify({ target, dueAt: new Date(dueAt).toISOString() }));
          }
        }
      }

      if (userIds.length > 0) {
        await client.query(
          `
            INSERT INTO notifications (user_id, type, incident_id, actor_name, data)
            SELECT user_id::BIGINT, type, incident_id::BIGINT, $5, data::jsonb
            FROM unnest($1::TEXT[], $2::TEXT[], $3::TEXT[], $4::TEXT[])
              AS t(user_id, type, incident_id, data);
          `,
          [userIds, types, incidentIds, payloads, SYSTEM_ACTOR]
        );
      }

      await client.query("COMMIT");

      return userIds.length;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
};
