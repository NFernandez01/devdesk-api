import { pool } from "../../src/config/database.js";

// IPs con las que llegan los pedidos de los tests locales.
const LOCAL_IPS = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];

/**
 * Borra los contadores de rate limiting de las IPs locales (y de las IPs
 * extra indicadas), para que los tests no se bloqueen entre sí ni entre
 * ejecuciones seguidas.
 */
export async function clearRateLimits(extraIps = []) {
  const ips = [...LOCAL_IPS, ...extraIps];

  await pool.query(
    `DELETE FROM auth_rate_limits
     WHERE split_part(key, ':ip:', 2) = ANY($1::TEXT[])`,
    [ips]
  );
}
