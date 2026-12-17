import { AppError } from "../utils/app-error.js";

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return next(new AppError("Authentication required", 401, { code: "AUTH_REQUIRED" }));
  }

  if (req.user.role !== "admin") {
    return next(new AppError("Administrator access required", 403));
  }

  return next();
}
