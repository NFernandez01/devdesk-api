
import "dotenv/config";
import bcrypt from "bcrypt";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { pool } from "../config/database.js";

const readline = createInterface({ input: stdin, output: stdout });

try {
  const email = await readline.question("Email del usuario: ");
  const password = await readline.question("Nueva contraseña: ");

  if (password.length < 12) {
    throw new Error("La contraseña debe tener al menos 12 caracteres");
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const result = await pool.query(
    `UPDATE users
     SET password_hash = $1
     WHERE email = $2
     RETURNING id, name, email, role`,
    [passwordHash, email.trim().toLowerCase()]
  );

  if (result.rowCount === 0) {
    throw new Error("No existe un usuario con ese email");
  }

  console.log("Contraseña actualizada correctamente:");
  console.log(result.rows[0]);
} catch (error) {
  console.error("Error:", error.message);
  process.exitCode = 1;
} finally {
  readline.close();
  await pool.end();
}
