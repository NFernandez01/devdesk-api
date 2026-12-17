import { AppError } from "./app-error.js";

// Límites de los campos de texto. Los que tienen columna VARCHAR coinciden
// con la base: así el error se informa como 400 antes de llegar a Postgres.
export const LIMITS = Object.freeze({
  userName: 100,
  email: 150,
  incidentTitle: 150,
  incidentDescription: 5000,
  commentBody: 5000,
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
  // Nombre del campo para el frontend: "Title" → "title".
  const params = { field: field.toLowerCase() };

  if (typeof value !== "string") {
    throw new AppError(`${field} is required and must be a string`, 400, { code: "FIELD_REQUIRED", params });
  }

  const text = value.trim();

  if (!text) {
    throw new AppError(`${field} is required`, 400, { code: "FIELD_REQUIRED", params });
  }

  if (max !== undefined && text.length > max) {
    throw new AppError(`${field} must not exceed ${max} characters`, 400, {
      code: "FIELD_TOO_LONG",
      params: { ...params, max }
    });
  }

  const forbidden = multiline
    ? MULTILINE_CONTROL_CHARS
    : SINGLE_LINE_CONTROL_CHARS;

  if (forbidden.test(text)) {
    throw new AppError(`${field} contains invalid characters`, 400, { code: "FIELD_INVALID_CHARACTERS", params });
  }

  return text;
}

/**
 * Exige un email válido. Devuelve el email recortado y en minúsculas.
 */
export function requireEmail(value) {
  const email = requireText(value, "Email", { max: LIMITS.email }).toLowerCase();

  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError("Invalid email address", 400, { code: "INVALID_EMAIL" });
  }

  return email;
}

/**
 * Exige una contraseña nueva: al menos 12 caracteres y como máximo 72 bytes,
 * el límite de bcrypt. No se recorta: los espacios son parte de la clave.
 */
export function requireNewPassword(value) {
  if (typeof value !== "string" || !value) {
    throw new AppError("Password is required and must be a string", 400, {
      code: "FIELD_REQUIRED",
      params: { field: "password" }
    });
  }

  if (value.length < LIMITS.passwordMinLength) {
    throw new AppError(
      `Password must contain at least ${LIMITS.passwordMinLength} characters`,
      400,
      { code: "PASSWORD_TOO_SHORT", params: { min: LIMITS.passwordMinLength } }
    );
  }

  if (Buffer.byteLength(value, "utf8") > LIMITS.passwordMaxBytes) {
    throw new AppError(
      `Password must not exceed ${LIMITS.passwordMaxBytes} bytes`,
      400,
      { code: "PASSWORD_TOO_LONG", params: { max: LIMITS.passwordMaxBytes } }
    );
  }

  return value;
}

// Idiomas de la interfaz.
export const LOCALES = Object.freeze(["es", "en"]);

/**
 * Idioma opcional de la interfaz. Devuelve undefined si no viene.
 */
export function parseLocale(value) {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (!LOCALES.includes(value)) {
    throw new AppError(`Invalid locale. Allowed: ${LOCALES.join(", ")}`, 400, { code: "INVALID_LOCALE" });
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

/**
 * Lee page y limit de la query string. Devuelve enteros válidos o
 * responde 400. Por defecto: página 1 y 10 resultados (máximo 100).
 */
export function parsePagination(query = {}, { defaultLimit = 10, maxLimit = 100 } = {}) {
  const parse = (value, fallback) => {
    if (value === undefined) {
      return fallback;
    }

    if (typeof value !== "string" || !/^[1-9]\d{0,8}$/.test(value)) {
      return NaN;
    }

    return Number(value);
  };

  const page = parse(query.page, 1);
  const limit = parse(query.limit, defaultLimit);

  if (!Number.isSafeInteger(page)) {
    throw new AppError("Page must be a positive integer", 400);
  }

  if (!Number.isSafeInteger(limit) || limit > maxLimit) {
    throw new AppError(`Limit must be between 1 and ${maxLimit}`, 400);
  }

  return { page, limit, offset: (page - 1) * limit };
}

/**
 * Arma el bloque "pagination" de las respuestas de listados.
 */
export function buildPagination(totalItems, { page, limit }) {
  const totalPages = Math.ceil(totalItems / limit);

  return {
    page,
    limit,
    totalItems,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1
  };
}

/**
 * Texto de búsqueda opcional: recortado y con largo máximo. Si no viene
 * (o no es texto) devuelve "" y no se filtra.
 */
export function parseSearch(value) {
  const search = typeof value === "string" ? value.trim() : "";

  if (search.length > LIMITS.search) {
    throw new AppError(`Search must not exceed ${LIMITS.search} characters`, 400);
  }

  return search;
}

/**
 * Valor opcional que debe ser uno de una lista cerrada.
 */
export function parseOption(value, field, allowed, fallback = undefined) {
  if (value === undefined || value === "") {
    return fallback;
  }

  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new AppError(`Invalid ${field}. Allowed: ${allowed.join(", ")}`, 400);
  }

  return value;
}

const ISO_DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/**
 * Fecha y hora opcional en formato ISO 8601 (por ejemplo,
 * 2026-12-15T03:00:00.000Z). Devuelve un Date o undefined.
 */
export function parseDateTime(value, field) {
  if (value === undefined || value === "") {
    return undefined;
  }

  if (typeof value !== "string" || !ISO_DATETIME_PATTERN.test(value)) {
    throw new AppError(`${field} must be an ISO 8601 date`, 400);
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new AppError(`${field} must be a valid date`, 400);
  }

  return date;
}
