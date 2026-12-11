
import { pool } from "../config/database.js";

try {
  const result = await pool.query("SELECT NOW() AS current_time");

  console.log("PostgreSQL conectado correctamente");
  console.log("Hora del servidor:", result.rows[0].current_time);
} catch (error) {
  console.error("Error conectando con PostgreSQL:", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
