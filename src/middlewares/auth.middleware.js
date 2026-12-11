
import "dotenv/config";
import jwt from "jsonwebtoken";

import { AppError } from "../utils/app-error.js";

export function authenticateToken(req, res, next) {
  const authorization = req.headers.authorization;

  if (!authorization || !authorization.startsWith("Bearer ")) {
    return next(new AppError("Authentication required", 401));
  }

  const token = authorization.split(" ")[1];

  if (!token) {
    return next(new AppError("Invalid authentication token", 401));
  }

  try {
    const secret = process.env.JWT_SECRET;

    if (!secret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const payload = jwt.verify(token, secret);

    req.user = {
      id: payload.sub,
      role: payload.role
    };

    return next();
  } catch (error) {
    if (error instanceof AppError) {
      return next(error);
    }

    return next(new AppError("Invalid or expired token", 401));
  }
}
