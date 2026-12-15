import { AppError } from "../utils/app-error.js";

/**
 * Deja req.body siempre como un objeto. Sin body (por ejemplo, un POST sin
 * contenido) queda {}, y cada validación informa qué campo falta. Un JSON
 * que no es un objeto (un array, por ejemplo) se rechaza con 400.
 */
export function normalizeJsonBody(req, res, next) {
  if (req.body === undefined) {
    req.body = {};
    return next();
  }

  if (
    req.body === null ||
    typeof req.body !== "object" ||
    Array.isArray(req.body)
  ) {
    return next(new AppError("Request body must be a JSON object", 400));
  }

  return next();
}
