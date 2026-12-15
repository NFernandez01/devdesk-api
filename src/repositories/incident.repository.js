
import { pool } from "../config/database.js";
import { escapeLikePattern } from "../utils/validation.js";

export const incidentRepository = {
  async create(data) {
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

    // Restricción de acceso: incidentes creados por el usuario.
    if (filters.createdBy) {
      values.push(filters.createdBy);
      conditions.push(`created_by = $${values.length}`);
    }

    // Filtro por estado.
    if (filters.status) {
      values.push(filters.status);
      conditions.push(`status = $${values.length}`);
    }

    // Filtro por prioridad.
    if (filters.priority) {
      values.push(filters.priority);
      conditions.push(`priority = $${values.length}`);
    }

    // Búsqueda parcial en título y descripción. Los comodines (% y _) que
    // escriba el usuario se escapan para buscarlos de forma literal.
    if (filters.search) {
      values.push(`%${escapeLikePattern(filters.search)}%`);
      conditions.push(
        `(title ILIKE $${values.length} ESCAPE '\\' OR description ILIKE $${values.length} ESCAPE '\\')`
      );
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    // Total de incidentes que coinciden con los filtros.
    const countQuery = `
      SELECT COUNT(*) AS total
      FROM incidents
      ${whereClause};
    `;

    const countResult = await pool.query(countQuery, values);
    const total = Number(countResult.rows[0].total);

    // Paginación.
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 10;
    const offset = (page - 1) * limit;

    const paginationValues = [...values, limit, offset];

    const dataQuery = `
      SELECT *
      FROM incidents
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $${values.length + 1}
      OFFSET $${values.length + 2};
    `;

    const dataResult = await pool.query(dataQuery, paginationValues);

    return {
      data: dataResult.rows,
      total,
      page,
      limit
    };
  },

  async findById(id, filters = {}) {
    let query = `
      SELECT *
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

  async findAssignedToTechnician(technicianId) {
    const query = `
      SELECT *
      FROM incidents
      WHERE assigned_to = $1
      ORDER BY created_at DESC;
    `;

    const result = await pool.query(query, [technicianId]);

    return result.rows;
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

  async updateStatusWithHistory(id, status, changedBy, technicianId = null) {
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

      const updateResult = await client.query(
        `
          UPDATE incidents
          SET
            status = $1,
            updated_at = NOW()
          WHERE id = $2
          RETURNING *;
        `,
        [status, id]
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

  async updatePriority(id, priority) {
    const query = `
      UPDATE incidents
      SET
        priority = $1,
        updated_at = NOW()
      WHERE id = $2
      RETURNING *;
    `;

    const result = await pool.query(query, [priority, id]);

    return result.rows[0] || null;
  },

  async assignTechnician(id, technicianId) {
    const query = `
      UPDATE incidents
      SET
        assigned_to = $1,
        updated_at = NOW()
      WHERE id = $2
      RETURNING *;
    `;

    const result = await pool.query(query, [technicianId, id]);

    return result.rows[0] || null;
  }
};
