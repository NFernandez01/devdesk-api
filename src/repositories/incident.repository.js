
import { pool } from "../config/database.js";
import { auditLogRepository } from "./audit-log.repository.js";
import { notificationRepository } from "./notification.repository.js";
import { escapeLikePattern } from "../utils/validation.js";
import { queueSql, slaSql } from "../utils/sla.js";

// Columnas del incidente más los nombres de quien lo creó y del técnico
// asignado. Se usan subconsultas (no JOIN) para que los filtros y el orden
// sigan refiriéndose solo a columnas de "incidents", sin ambigüedad.
const SELECT_WITH_NAMES = `
  incidents.*,
  (SELECT name FROM users WHERE users.id = incidents.created_by) AS created_by_name,
  (SELECT name FROM users WHERE users.id = incidents.assigned_to) AS assigned_to_name
`;

export const incidentRepository = {
  async create(data) {
    // Los vencimientos del SLA los completa la base (trigger
    // incidents_set_sla_due) con la política de la prioridad.
    const query = `
      INSERT INTO incidents (
        title,
        description,
        priority,
        created_by
      )
      VALUES ($1, $2, $3, $4)
      RETURNING *;
    `;

    const values = [
      data.title,
      data.description,
      data.priority || "medium",
      data.createdBy
    ];

    const result = await pool.query(query, values);

    return result.rows[0];
  },

  async findAll(filters = {}) {
    const conditions = [];
    const values = [];

    // Agrega una condición: cada "?" se reemplaza por el parámetro nuevo.
    const add = (sql, value) => {
      values.push(value);
      conditions.push(sql.replaceAll("?", `$${values.length}`));
    };

    // Alcance de acceso (lo fija el controlador, no el usuario).
    if (filters.scopeCreatedBy) {
      add("created_by = ?", filters.scopeCreatedBy);
    }

    if (filters.scopeAssignedTo) {
      add("assigned_to = ?", filters.scopeAssignedTo);
    }

    // Filtros elegidos por el usuario.
    if (filters.status) {
      add("status = ?", filters.status);
    }

    if (filters.priority) {
      add("priority = ?", filters.priority);
    }

    if (filters.assignedTo) {
      add("assigned_to = ?", filters.assignedTo);
    }

    if (filters.unassigned) {
      conditions.push("assigned_to IS NULL");
    }

    // Cola de trabajo (ver utils/sla.js).
    if (filters.queue) {
      conditions.push(queueSql(filters.queue, filters.currentUserId, values));
    }

    if (filters.createdFrom) {
      add("created_at >= ?", filters.createdFrom);
    }

    if (filters.createdTo) {
      add("created_at < ?", filters.createdTo);
    }

    // Búsqueda parcial en título y descripción. Los comodines (% y _) que
    // escriba el usuario se escapan para buscarlos de forma literal.
    if (filters.search) {
      add(
        "(title ILIKE ? ESCAPE '\\' OR description ILIKE ? ESCAPE '\\')",
        `%${escapeLikePattern(filters.search)}%`
      );
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total FROM incidents ${whereClause};`,
      values
    );

    const total = Number(countResult.rows[0].total);

    // El orden sale de una lista cerrada: nunca se arma con texto del usuario.
    const direction = filters.order === "asc" ? "ASC" : "DESC";

    const orderBy = {
      created_at: `created_at ${direction}, id ${direction}`,
      updated_at: `updated_at ${direction}, id ${direction}`,
      priority: `CASE priority
          WHEN 'critical' THEN 4
          WHEN 'high' THEN 3
          WHEN 'medium' THEN 2
          ELSE 1
        END ${direction}, created_at DESC, id DESC`,
      // Próximo vencimiento pendiente; los que no tienen (resueltos o
      // cerrados) van al final.
      sla_due: `${slaSql().nextDue} ${direction} NULLS LAST, id ${direction}`
    }[filters.sortBy ?? "created_at"];

    const limit = filters.limit ?? 10;
    const offset = filters.offset ?? 0;

    const dataResult = await pool.query(
      `
        SELECT ${SELECT_WITH_NAMES}
        FROM incidents
        ${whereClause}
        ORDER BY ${orderBy}
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2};
      `,
      [...values, limit, offset]
    );

    return {
      data: dataResult.rows,
      total
    };
  },

  async findById(id, filters = {}) {
    let query = `
      SELECT ${SELECT_WITH_NAMES}
      FROM incidents
      WHERE id = $1
    `;

    const values = [id];

    if (filters.visibleTo) {
      query += " AND (created_by = $2 OR assigned_to = $2)";
      values.push(filters.visibleTo);
    }

    const result = await pool.query(query, values);

    return result.rows[0] || null;
  },

  async findHistory(id, user) {
    // Primero verificamos que el usuario tenga acceso al incidente.
    const accessResult = await pool.query(
      `
        SELECT id
        FROM incidents
        WHERE
          id = $1
          AND (
            $2 = 'admin'
            OR created_by = $3
            OR assigned_to = $3
          );
      `,
      [id, user.role, user.id]
    );

    if (!accessResult.rows[0]) {
      return null;
    }

    // Si tiene acceso, recuperamos el historial completo.
    const historyResult = await pool.query(
      `
        SELECT
          ih.id,
          ih.incident_id,
          ih.changed_by,
          u.name AS changed_by_name,
          ih.old_status,
          ih.new_status,
          ih.changed_at
        FROM incident_history ih
        INNER JOIN users u ON u.id = ih.changed_by
        WHERE ih.incident_id = $1
        ORDER BY ih.changed_at ASC, ih.id ASC;
      `,
      [id]
    );

    return historyResult.rows;
  },

  async updateStatusWithHistory(id, status, changedBy, technicianId = null, audit = null) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const incidentResult = await client.query(
        `
          SELECT *
          FROM incidents
          WHERE
            id = $1
            AND ($2::BIGINT IS NULL OR assigned_to = $2)
          FOR UPDATE;
        `,
        [id, technicianId]
      );

      const incident = incidentResult.rows[0];

      if (!incident) {
        await client.query("ROLLBACK");
        return null;
      }

      const oldStatus = incident.status;

      // SLA: la primera acción de alguien que no es el creador (o resolver
      // o cerrar) es la primera respuesta. Resolver o cerrar cumple la
      // resolución; reabrir la vuelve a poner en curso.
      const updateResult = oldStatus === status
        ? await client.query(
          "UPDATE incidents SET updated_at = NOW() WHERE id = $1 RETURNING *;",
          [id]
        )
        : await client.query(
          `
            UPDATE incidents
            SET
              status = $1::VARCHAR,
              updated_at = NOW(),
              first_responded_at = CASE
                WHEN first_responded_at IS NULL
                  AND (created_by <> $3::BIGINT OR $1::VARCHAR IN ('resolved', 'closed'))
                THEN NOW()
                ELSE first_responded_at
              END,
              resolved_at = CASE
                WHEN $1::VARCHAR IN ('resolved', 'closed') THEN COALESCE(resolved_at, NOW())
                ELSE NULL
              END
            WHERE id = $2
            RETURNING *;
          `,
          [status, id, changedBy]
        );

      const updatedIncident = updateResult.rows[0];

      if (oldStatus !== status) {
        await client.query(
          `
            INSERT INTO incident_history (
              incident_id,
              changed_by,
              old_status,
              new_status
            )
            VALUES ($1, $2, $3, $4);
          `,
          [id, changedBy, oldStatus, status]
        );

        if (audit) {
          await auditLogRepository.record(client, audit, {
            action: "incident.status_change",
            targetType: "incident",
            targetId: id,
            details: { from: oldStatus, to: status }
          });
        }

        // Aviso al creador y al técnico asignado (no a quien lo cambió).
        await notificationRepository.notifyIncident(client, {
          recipientIds: [incident.created_by, incident.assigned_to],
          actorId: changedBy,
          type: "incident.status_changed",
          incidentId: id,
          data: { from: oldStatus, to: status }
        });
      }

      await client.query("COMMIT");

      return updatedIncident;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  /**
   * Cambia la prioridad y registra el cambio (si lo hubo) en la misma
   * transacción.
   */
  async updatePriority(id, priority, audit = null) {
    return withTransaction(async (client) => {
      const current = await client.query(
        "SELECT priority FROM incidents WHERE id = $1 FOR UPDATE;",
        [id]
      );

      if (!current.rows[0]) {
        return null;
      }

      // Con otra prioridad cambian los vencimientos (siempre contados desde
      // la creación) y se vuelven a evaluar las alertas.
      const changed = current.rows[0].priority !== priority;

      const result = await client.query(
        changed
          ? `
            UPDATE incidents i
            SET
              priority = $1,
              updated_at = NOW(),
              first_response_due_at = i.created_at + make_interval(mins => p.first_response_minutes),
              resolution_due_at = i.created_at + make_interval(mins => p.resolution_minutes),
              first_response_alert = NULL,
              resolution_alert = NULL
            FROM sla_policies p
            WHERE i.id = $2 AND p.priority = $1
            RETURNING i.*;
          `
          : `
            UPDATE incidents
            SET
              priority = $1,
              updated_at = NOW()
            WHERE id = $2
            RETURNING *;
          `,
        [priority, id]
      );

      if (audit && current.rows[0].priority !== priority) {
        await auditLogRepository.record(client, audit, {
          action: "incident.priority_change",
          targetType: "incident",
          targetId: id,
          details: { from: current.rows[0].priority, to: priority }
        });
      }

      return result.rows[0];
    });
  },

  /**
   * Asigna un técnico y registra la reasignación (con los nombres del
   * momento) en la misma transacción.
   */
  async assignTechnician(id, technicianId, audit = null) {
    return withTransaction(async (client) => {
      const current = await client.query(
        `
          SELECT
            incidents.created_by,
            incidents.assigned_to,
            (SELECT name FROM users WHERE users.id = incidents.assigned_to) AS assigned_to_name
          FROM incidents
          WHERE id = $1
          FOR UPDATE;
        `,
        [id]
      );

      if (!current.rows[0]) {
        return null;
      }

      const result = await client.query(
        `
          UPDATE incidents
          SET
            assigned_to = $1,
            updated_at = NOW()
          WHERE id = $2
          RETURNING *;
        `,
        [technicianId, id]
      );

      const previous = current.rows[0];

      if (String(previous.assigned_to) === String(technicianId)) {
        return result.rows[0];
      }

      const technician = await client.query("SELECT name FROM users WHERE id = $1;", [technicianId]);

      // Aviso al técnico nuevo, al anterior (si había) y al creador; nunca
      // a quien asignó.
      await notificationRepository.notifyIncident(client, {
        recipientIds: [technicianId, previous.assigned_to, previous.created_by],
        actorId: audit?.actorId,
        type: "incident.assigned",
        incidentId: id,
        data: {
          technicianId: String(technicianId),
          technicianName: technician.rows[0]?.name ?? null,
          previousTechnicianId: previous.assigned_to === null ? null : String(previous.assigned_to)
        }
      });

      if (audit) {
        await auditLogRepository.record(client, audit, {
          action: "incident.assign",
          targetType: "incident",
          targetId: id,
          details: {
            from: previous.assigned_to === null ? null : String(previous.assigned_to),
            fromName: previous.assigned_to_name ?? null,
            to: String(technicianId),
            toName: technician.rows[0]?.name ?? null
          }
        });
      }

      return result.rows[0];
    });
  }
};

// Ejecuta "work" dentro de una transacción con un cliente propio.
async function withTransaction(work) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");

    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
