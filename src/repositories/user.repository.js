
import { pool } from "../config/database.js";

export const userRepository = {
  async findByEmail(email) {
    const query = `
      SELECT id, name, email, password_hash, role
      FROM users
      WHERE email = $1;
    `;

    const result = await pool.query(query, [email]);

    return result.rows[0] || null;
  },

  async findById(id) {
    const query = `
      SELECT id, name, email, role
      FROM users
      WHERE id = $1;
    `;

    const result = await pool.query(query, [id]);

    return result.rows[0] || null;
  },

  async create(data) {
    const query = `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ($1, $2, $3, 'user')
      RETURNING id, name, email, role, created_at;
    `;

    const values = [
      data.name,
      data.email,
      data.passwordHash
    ];

    const result = await pool.query(query, values);

    return result.rows[0];
  }
};
