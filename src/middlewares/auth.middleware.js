import jwt from "jsonwebtoken";

import { jwtSecret } from "../config/secrets.js";
import { JWT_OPTIONS } from "../config/jwt.js";
import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";

export async function authenticateToken(req, res, next) {
  const authorization = req.headers.authorization;

  if (!authorization || !authorization.startsWith("Bearer ")) {
    return next(new AppError("Authentication required", 401, { code: "AUTH_REQUIRED" }));
  }

  const token = authorization.split(" ")[1];

  if (!token) {
    return next(new AppError("Invalid authentication token", 401, { code: "SESSION_EXPIRED" }));
  }

  let payload;

  try {
    if (!jwtSecret) {
      throw new Error("JWT_SECRET is not configured");
    }

    // Solo se aceptan tokens HS256 emitidos por esta API para el frontend.
    payload = jwt.verify(token, jwtSecret, {
      algorithms: [JWT_OPTIONS.algorithm],
      issuer: JWT_OPTIONS.issuer,
      audience: JWT_OPTIONS.audience
    });
  } catch (error) {
    return next(new AppError("Invalid or expired token", 401, { code: "SESSION_EXPIRED" }));
  }

  try {
    const user = await userRepository.findById(payload.sub);

    if (!user || !user.is_active) {
      return next(new AppError("User account is inactive or unavailable", 401, { code: "ACCOUNT_INACTIVE" }));
    }

    req.user = {
      id: user.id,
      role: user.role
    };

    return next();
  } catch (error) {
    return next(error);
  }
}
