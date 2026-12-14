
import { AppError } from "../utils/app-error.js";

export function requireTrustedOrigin(req, res, next) {
  const allowedOrigin =
    process.env.FRONTEND_ORIGIN || "http://localhost:5173";

  const requestOrigin = req.headers.origin;

  if (!requestOrigin || requestOrigin !== allowedOrigin) {
    return next(new AppError("Origin not allowed", 403));
  }

  next();
}
