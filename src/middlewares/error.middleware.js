import { STATUS_CODES } from "node:http";

import { AppError, defaultErrorCode } from "../utils/app-error.js";

// Errores de Postgres causados por un dato inválido que se escapó de las
// validaciones: se responden como 400 y no como error del servidor.
const INVALID_INPUT_PG_CODES = new Set([
  "22001", // string_data_right_truncation: texto demasiado largo
  "22003", // numeric_value_out_of_range: número fuera de rango
  "22P02", // invalid_text_representation: formato inválido (p. ej. un ID)
  "23514"  // check_violation: valor no permitido por un CHECK
]);

function toHttpError(error) {
  if (error instanceof AppError) {
    return { statusCode: error.statusCode, message: error.message, code: error.code, params: error.params };
  }

  // Errores del lector de JSON de Express: mensajes propios, sin exponer
  // el texto interno del parser.
  if (error.type === "entity.parse.failed") {
    return { statusCode: 400, message: "Malformed JSON body", code: "MALFORMED_JSON" };
  }

  if (error.type === "entity.too.large") {
    return { statusCode: 413, message: "Request body is too large", code: "PAYLOAD_TOO_LARGE" };
  }

  if (INVALID_INPUT_PG_CODES.has(error.code)) {
    return { statusCode: 400, message: "Invalid input" };
  }

  // Cualquier otro error de cliente conocido: solo el texto estándar del
  // código HTTP. El resto es un error del servidor.
  const statusCode = error.statusCode || error.status;

  if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
    return { statusCode, message: STATUS_CODES[statusCode] || "Bad request" };
  }

  return { statusCode: 500, message: "Internal server error" };
}

export function errorMiddleware(error, req, res, next) {
  const { statusCode, message, code = defaultErrorCode(statusCode), params } = toHttpError(error);

  if (statusCode >= 500) {
    console.error("[ERROR]", error);
  } else if (INVALID_INPUT_PG_CODES.has(error.code)) {
    // Dato inválido que no detectó ninguna validación: se registra para
    // poder agregar la validación que falta.
    console.warn("[INVALID INPUT]", error.code || error.type, error.message);
  }

  // "code" es estable y el frontend lo traduce; "message" es el respaldo.
  return res.status(statusCode).json({
    success: false,
    message,
    code,
    ...(params ? { params } : {})
  });
}
