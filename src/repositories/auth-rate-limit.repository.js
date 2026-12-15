import { pool } from "../config/database.js";

export const authRateLimitRepository = {
  /**
   * Suma un intento a la clave y devuelve el total de la ventana actual.
   * Es una sola sentencia atómica: aunque lleguen varios pedidos a la vez
   * (incluso desde distintas instancias de Lambda), ninguno se pierde.
   * Si la ventana anterior ya venció, el contador vuelve a empezar en 1.
   */
  async hit(key, windowSeconds) {
    const query = `
      INSERT INTO auth_rate_limits (key, hits, reset_at)
      VALUES ($1, 1, NOW() + make_interval(secs => $2))
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE
          WHEN auth_rate_limits.reset_at <= NOW() THEN 1
          ELSE auth_rate_limits.hits + 1
        END,
        reset_at = CASE
          WHEN auth_rate_limits.reset_at <= NOW() THEN EXCLUDED.reset_at
          ELSE auth_rate_limits.reset_at
        END
      RETURNING
        hits,
        CEIL(EXTRACT(EPOCH FROM (reset_at - NOW())))::INTEGER AS retry_after_seconds;
    `;

    const result = await pool.query(query, [key, windowSeconds]);

    return result.rows[0];
  },

  /**
   * Devuelve el contador vigente de la clave, o null si no hay uno activo.
   */
  async find(key) {
    const query = `
      SELECT
        hits,
        CEIL(EXTRACT(EPOCH FROM (reset_at - NOW())))::INTEGER AS retry_after_seconds
      FROM auth_rate_limits
      WHERE key = $1
        AND reset_at > NOW();
    `;

    const result = await pool.query(query, [key]);

    return result.rows[0] || null;
  },

  async clear(key) {
    await pool.query(
      "DELETE FROM auth_rate_limits WHERE key = $1",
      [key]
    );
  },

  async deleteExpired() {
    await pool.query(
      "DELETE FROM auth_rate_limits WHERE reset_at <= NOW()"
    );
  }
};
