
import { pool } from "../config/database.js";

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
    let query = `
      SELECT *
      FROM incidents
    `;

    const values = [];

    if (filters.createdBy) {
      query += " WHERE created_by = $1";
      values.push(filters.createdBy);
    }

    query += " ORDER BY created_at DESC";

    const result = await pool.query(query, values);

    return result.rows;
  },

  async findById(id, filters = {}) {
    let query = `
      SELECT *
      FROM incidents
      WHERE id = $1
    `;

    const values = [id];

    if (filters.createdBy) {
      query += " AND created_by = $2";
      values.push(filters.createdBy);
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

  async updateStatus(id, status) {
    const query = `
      UPDATE incidents
      SET
        status = $1,
        updated_at = NOW()
      WHERE id = $2
      RETURNING *;
    `;

    const result = await pool.query(query, [status, id]);

    return result.rows[0] || null;
  },

  async updateStatusForTechnician(id, status, technicianId) {
    const query = `
      UPDATE incidents
      SET
        status = $1,
        updated_at = NOW()
      WHERE
        id = $2
        AND assigned_to = $3
      RETURNING *;
    `;

    const result = await pool.query(query, [
      status,
      id,
      technicianId
    ]);

    return result.rows[0] || null;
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
