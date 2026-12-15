import { AppError } from "./app-error.js";

// Límites de los campos de texto. Los que tienen columna VARCHAR coinciden
// con la base: así el error se informa como 400 antes de llegar a Postgres.
export const LIMITS = Object.freeze({
  userName: 100,
  email: 150,
  incidentTitle: 150,
  incidentDescription: 5000,
  search: 100,
  passwordMinLength: 12,
  // bcrypt solo usa los primeros 72 bytes: lo que sigue se ignoraría.
  passwordMaxBytes: 72
});

// Mayor valor de una columna BIGINT de Postgres.
const MAX_BIGINT = 9223372036854775807n;

// Caracteres de control (invisibles). En textos de varias líneas se
// permiten el tabulador y los saltos de línea.
const SINGLE_LINE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const MULTILINE_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Exige un texto: valida el tipo, recorta espacios, controla el largo y
 * rechaza caracteres de control. Devuelve el texto recortado.
 */
export function requireText(value, field, { max, multiline = false } = {}) {
  if (typeof value !== "string") {
    throw new AppError(`${field} is required and must be a string`, 400);
  }

  const text = value.trim();

  if (!text) {
    throw new AppError(`${field} is required`, 400);
  }

  if (max !== undefined && text.length > max) {
    throw new AppError(`${field} must not exceed ${max} characters`, 400);
  }

  const forbidden = multiline
    ? MULTILINE_CONTROL_CHARS
    : SINGLE_LINE_CONTROL_CHARS;

  if (forbidden.test(text)) {
    throw new AppError(`${field} contains invalid characters`, 400);
  }

  return text;
}

/**
 * Exige un email válido. Devuelve el email recortado y en minúsculas.
 */
export function requireEmail(value) {
  const email = requireText(value, "Email", { max: LIMITS.email }).toLowerCase();

  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError("Invalid email address", 400);
  }

  return email;
}

/**
 * Exige una contraseña nueva: al menos 12 caracteres y como máximo 72 bytes,
 * el límite de bcrypt. No se recorta: los espacios son parte de la clave.
 */
export function requireNewPassword(value) {
  if (typeof value !== "string" || !value) {
    throw new AppError("Password is required and must be a string", 400);
  }

  if (value.length < LIMITS.passwordMinLength) {
    throw new AppError(
      `Password must contain at least ${LIMITS.passwordMinLength} characters`,
      400
    );
  }

  if (Buffer.byteLength(value, "utf8") > LIMITS.passwordMaxBytes) {
    throw new AppError(
      `Password must not exceed ${LIMITS.passwordMaxBytes} bytes`,
      400
    );
  }

  return value;
}

/**
 * Valida un ID numérico (entero positivo dentro del rango de BIGINT).
 * Devuelve el ID como texto, el formato en que lo usan las consultas.
 */
export function parseId(value, field = "ID") {
  const text = typeof value === "number" ? String(value) : value;

  if (
    typeof text !== "string" ||
    !/^[1-9]\d{0,18}$/.test(text) ||
    BigInt(text) > MAX_BIGINT
  ) {
    throw new AppError(`Invalid ${field}`, 400);
  }

  return text;
}

/**
 * Escapa los comodines de LIKE/ILIKE (% y _) y la barra invertida, para
 * que la búsqueda trate el texto del usuario de forma literal.
 */
export function escapeLikePattern(text) {
  return text.replace(/[\\%_]/g, "\\$&");
}

/**
 * Valida los datos de un usuario nuevo (registro o alta por un admin).
 */
export function validateNewUser(data) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new AppError("Invalid user data", 400);
  }

  return {
    name: requireText(data.name, "Name", { max: LIMITS.userName }),
    email: requireEmail(data.email),
    password: requireNewPassword(data.password)
  };
}
