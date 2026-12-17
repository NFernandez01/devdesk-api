
// Código por defecto según el estado HTTP, cuando el error no trae uno propio.
const DEFAULT_CODES = Object.freeze({
  400: "INVALID_INPUT",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "TOO_MANY_REQUESTS",
  500: "INTERNAL_ERROR"
});

export function defaultErrorCode(statusCode) {
  return DEFAULT_CODES[statusCode] ?? (statusCode >= 500 ? "INTERNAL_ERROR" : "REQUEST_ERROR");
}

/**
 * Error con estado HTTP y un código estable (por ejemplo, "EMAIL_TAKEN").
 * El frontend traduce el código; "message" queda en inglés como respaldo.
 * "params" lleva los datos que necesita el mensaje (campo, máximo, etc.).
 */
export class AppError extends Error {
  constructor(message, statusCode = 500, { code, params } = {}) {
    super(message);

    this.statusCode = statusCode;
    this.code = code ?? defaultErrorCode(statusCode);
    this.params = params;
    this.name = "AppError";

    Error.captureStackTrace(this, this.constructor);
  }
}
