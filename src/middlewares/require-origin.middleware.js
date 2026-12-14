import { AppError } from "../utils/app-error.js";
import { allowedOrigins } from "../config/allowed-origins.js";

export function requireTrustedOrigin(req, res, next) {
  const requestOrigin = req.headers.origin;

  if (!requestOrigin || !allowedOrigins.includes(requestOrigin)) {
    return next(new AppError("Origin not allowed", 403));
  }

  next();
}
