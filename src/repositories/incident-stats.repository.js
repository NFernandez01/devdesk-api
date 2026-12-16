import { pool } from "../config/database.js";
import { QUEUES, queueSql, slaSql } from "../utils/sla.js";

/**
 * Condición de alcance sobre la tabla "incidents" (alias i). El admin ve
 * todo; el técnico, lo asignado a él; el usuario, lo que creó.
 */
function scopeClause(scope, values) {
  if (scope.scopeAssignedTo) {
    values.push(scope.scopeAssignedTo);
    return `i.assigned_to = $${values.length}`;
  }

  if (scope.scopeCreatedBy) {
    values.push(scope.scopeCreatedBy);
    return `i.created_by = $${values.length}`;
  }

  return "TRUE";
}

export const incidentStatsRepository = {
  /**
   * Totales por estado y desglose de los incidentes activos (abiertos o en
   * curso) por prioridad y sin asignar.
   */
  async totals(scope) {
    const values = [];
    const where = scopeClause(scope, values);

    const result = await pool.query(
      `
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE status = 'open')::int AS open,
          COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
          COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved,
          COUNT(*) FILTER (WHERE status = 'closed')::int AS closed,
          COUNT(*) FILTER (WHERE status IN ('open', 'in_progress'))::int AS active_total,
          COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND priority = 'critical')::int AS active_critical,
          COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND priority = 'high')::int AS active_high,
          COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND priority = 'medium')::int AS active_medium,
          COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND priority = 'low')::int AS active_low,
          COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND assigned_to IS NULL)::int AS active_unassigned
        FROM incidents i
        WHERE ${where};
      `,
      values
    );

    return result.rows[0];
  },

  /**
   * Incidentes creados y resueltos por día durante los últimos "days" días,
   * contando los días en la zona horaria del usuario. Incluye los días sin
   * actividad (con 0).
   */
  async activity(scope, { days, timeZone }) {
    const values = [timeZone, days];
    const where = scopeClause(scope, values);

    const result = await pool.query(
      `
        WITH bounds AS (
          SELECT
            (NOW() AT TIME ZONE $1)::date AS today,
            (((NOW() AT TIME ZONE $1)::date - ($2::int - 1))::timestamp AT TIME ZONE $1) AS since
        ),
        days AS (
          SELECT generate_series(
            (SELECT today FROM bounds) - ($2::int - 1),
            (SELECT today FROM bounds),
            INTERVAL '1 day'
          )::date AS day
        ),
        created AS (
          SELECT (i.created_at AT TIME ZONE $1)::date AS day, COUNT(*)::int AS total
          FROM incidents i
          WHERE ${where} AND i.created_at >= (SELECT since FROM bounds)
          GROUP BY 1
        ),
        resolved AS (
          SELECT (h.changed_at AT TIME ZONE $1)::date AS day, COUNT(*)::int AS total
          FROM incident_history h
          INNER JOIN incidents i ON i.id = h.incident_id
          WHERE ${where}
            AND h.new_status = 'resolved'
            AND h.changed_at >= (SELECT since FROM bounds)
          GROUP BY 1
        )
        SELECT
          to_char(d.day, 'YYYY-MM-DD') AS date,
          COALESCE(c.total, 0) AS created,
          COALESCE(r.total, 0) AS resolved
        FROM days d
        LEFT JOIN created c ON c.day = d.day
        LEFT JOIN resolved r ON r.day = d.day
        ORDER BY d.day;
      `,
      values
    );

    return result.rows;
  },

  /**
   * Tiempo de resolución: horas entre que se creó el incidente y la primera
   * vez que pasó a "resolved", para los resueltos dentro del período.
   */
  async resolution(scope, { days, timeZone }) {
    const values = [timeZone, days];
    const where = scopeClause(scope, values);

    const result = await pool.query(
      `
        WITH first_resolution AS (
          SELECT i.id, MIN(h.changed_at) - i.created_at AS elapsed, MIN(h.changed_at) AS resolved_at
          FROM incidents i
          INNER JOIN incident_history h
            ON h.incident_id = i.id AND h.new_status = 'resolved'
          WHERE ${where}
          GROUP BY i.id, i.created_at
        )
        SELECT
          COUNT(*)::int AS count,
          ROUND((AVG(EXTRACT(EPOCH FROM elapsed)) / 3600)::numeric, 1)::float AS average_hours,
          ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM elapsed)) / 3600)::numeric, 1)::float AS median_hours
        FROM first_resolution
        WHERE resolved_at >= (((NOW() AT TIME ZONE $1)::date - ($2::int - 1))::timestamp AT TIME ZONE $1);
      `,
      values
    );

    return result.rows[0];
  },

  /**
   * Cumplimiento del SLA en el período (objetivos cumplidos dentro del
   * período: a tiempo sobre el total) y estado actual de los activos.
   */
  async sla(scope, { days, timeZone }) {
    const values = [timeZone, days];
    const where = scopeClause(scope, values);
    const sla = slaSql("i.");

    const result = await pool.query(
      `
        WITH bounds AS (
          SELECT (((NOW() AT TIME ZONE $1)::date - ($2::int - 1))::timestamp AT TIME ZONE $1) AS since
        )
        SELECT
          COUNT(*) FILTER (WHERE i.first_responded_at >= b.since)::int AS responded,
          COUNT(*) FILTER (
            WHERE i.first_responded_at >= b.since AND i.first_responded_at <= i.first_response_due_at
          )::int AS responded_in_time,
          COUNT(*) FILTER (WHERE i.resolved_at >= b.since)::int AS resolved,
          COUNT(*) FILTER (
            WHERE i.resolved_at >= b.since AND i.resolved_at <= i.resolution_due_at
          )::int AS resolved_in_time,
          COUNT(*) FILTER (WHERE ${sla.overdue})::int AS overdue,
          COUNT(*) FILTER (WHERE ${sla.atRisk})::int AS at_risk
        FROM incidents i
        CROSS JOIN bounds b
        WHERE ${where};
      `,
      values
    );

    return result.rows[0];
  },

  /**
   * Cuántos incidentes hay en cada cola de trabajo, dentro del alcance.
   */
  async queueCounts(scope, userId) {
    const values = [];
    const where = scopeClause(scope, values);

    const columns = QUEUES.map(
      (queue) => `COUNT(*) FILTER (WHERE ${queueSql(queue, userId, values, "i.")})::int AS ${queue}`
    );

    const result = await pool.query(
      `
        SELECT ${columns.join(",\n          ")}
        FROM incidents i
        WHERE ${where};
      `,
      values
    );

    return result.rows[0];
  }
};
