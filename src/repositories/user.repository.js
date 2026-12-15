import { pool } from "../config/database.js";
import { escapeLikePattern } from "../utils/validation.js";

const ADMIN_LOCK_ID = 72419031;

export const userRepository = {
  async findByEmail(email) {
    const query = `
      SELECT id, name, email, password_hash, role, is_active
      FROM users
      WHERE email = $1;
    `;

    const result = await pool.query(query, [email]);

    return result.rows[0] || null;
  },

  async findById(id) {
    const query = `
      SELECT id, name, email, role, is_active
      FROM users
      WHERE id = $1;
    `;

    const result = await pool.query(query, [id]);

    return result.rows[0] || null;
  },

  async findPage(filters = {}) {
    const conditions = [];
    const values = [];

    const add = (sql, value) => {
      values.push(value);
      conditions.push(sql.replaceAll("?", `$${values.length}`));
    };

    if (filters.role) {
      add("role = ?", filters.role);
    }

    if (filters.status) {
      add("is_active = ?", filters.status === "active");
    }

    if (filters.search) {
      add(
        "(name ILIKE ? ESCAPE '\\' OR email ILIKE ? ESCAPE '\\')",
        `%${escapeLikePattern(filters.search)}%`
      );
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM users ${whereClause};`,
      values
    );

    const dataResult = await pool.query(
      `
        SELECT id, name, email, role, is_active, created_at
        FROM users
        ${whereClause}
        ORDER BY created_at DESC, id DESC
        LIMIT $${values.length + 1}
        OFFSET $${values.length + 2};
      `,
      [...values, filters.limit ?? 10, filters.offset ?? 0]
    );

    return {
      data: dataResult.rows,
      total: countResult.rows[0].total
    };
  },

  // Totales de todas las cuentas (sin filtros), para las tarjetas de resumen.
  async summary() {
    const result = await pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE role = 'admin')::int AS admins,
        COUNT(*) FILTER (WHERE role = 'technician')::int AS technicians,
        COUNT(*) FILTER (WHERE is_active)::int AS active,
        COUNT(*) FILTER (WHERE NOT is_active)::int AS inactive
      FROM users;
    `);

    return result.rows[0];
  },

  async create(data) {
    const query = `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ($1, $2, $3, $4)
      RETURNING id, name, email, role, is_active, created_at;
    `;

    const values = [
      data.name,
      data.email,
      data.passwordHash,
      data.role || "user"
    ];

    const result = await pool.query(query, values);

    return result.rows[0];
  },

  async updateRole(id, role) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      await client.query(
        "SELECT pg_advisory_xact_lock($1)",
        [ADMIN_LOCK_ID]
      );

      const currentResult = await client.query(
        `
          SELECT id, name, email, role, is_active, created_at
          FROM users
          WHERE id = $1
          FOR UPDATE;
        `,
        [id]
      );

      const currentUser = currentResult.rows[0];

      if (!currentUser) {
        await client.query("COMMIT");
        return null;
      }

      if (
        currentUser.role === "admin" &&
        currentUser.is_active &&
        role !== "admin"
      ) {
        const adminCountResult = await client.query(
          `
            SELECT COUNT(*)::int AS count
            FROM users
            WHERE role = 'admin'
              AND is_active = TRUE;
          `
        );

        if (adminCountResult.rows[0].count <= 1) {
          const error = new Error(
            "The last active administrator cannot be demoted"
          );

          error.code = "LAST_ADMIN";
          throw error;
        }
      }

      const result = await client.query(
        `
          UPDATE users
          SET role = $2
          WHERE id = $1
          RETURNING id, name, email, role, is_active, created_at;
        `,
        [id, role]
      );

      await client.query("COMMIT");

      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  async updateStatus(id, isActive) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      await client.query(
        "SELECT pg_advisory_xact_lock($1)",
        [ADMIN_LOCK_ID]
      );

      const currentResult = await client.query(
        `
          SELECT id, name, email, role, is_active, created_at
          FROM users
          WHERE id = $1
          FOR UPDATE;
        `,
        [id]
      );

      const currentUser = currentResult.rows[0];

      if (!currentUser) {
        await client.query("COMMIT");
        return null;
      }

      if (
        currentUser.role === "admin" &&
        currentUser.is_active &&
        !isActive
      ) {
        const adminCountResult = await client.query(
          `
            SELECT COUNT(*)::int AS count
            FROM users
            WHERE role = 'admin'
              AND is_active = TRUE;
          `
        );

        if (adminCountResult.rows[0].count <= 1) {
          const error = new Error(
            "The last active administrator cannot be deactivated"
          );

          error.code = "LAST_ACTIVE_ADMIN";
          throw error;
        }
      }

      const result = await client.query(
        `
          UPDATE users
          SET is_active = $2
          WHERE id = $1
          RETURNING id, name, email, role, is_active, created_at;
        `,
        [id, isActive]
      );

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
