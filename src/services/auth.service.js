
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import {
  createHash,
  randomBytes,
  randomUUID
} from "node:crypto";

import { jwtSecret } from "../config/secrets.js";
import { userRepository } from "../repositories/user.repository.js";
import { refreshSessionRepository } from "../repositories/refresh-session.repository.js";
import { AppError } from "../utils/app-error.js";

const ACCESS_TOKEN_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "15m";
const REFRESH_TOKEN_TTL_DAYS = 7;

function generateAccessToken(user) {
  if (!jwtSecret) {
    throw new Error("JWT_SECRET is not configured");
  }

  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role
    },
    jwtSecret,
    {
      expiresIn: ACCESS_TOKEN_EXPIRES_IN
    }
  );
}

function generateRefreshToken() {
  return randomBytes(64).toString("base64url");
}

function hashRefreshToken(token) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

function getRefreshTokenExpiration() {
  const expiration = new Date();

  expiration.setDate(
    expiration.getDate() + REFRESH_TOKEN_TTL_DAYS
  );

  return expiration;
}

async function createRefreshSession(userId) {
  const refreshToken = generateRefreshToken();

  await refreshSessionRepository.create({
    userId,
    familyId: randomUUID(),
    tokenHash: hashRefreshToken(refreshToken),
    expiresAt: getRefreshTokenExpiration()
  });

  return refreshToken;
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  };
}

export const authService = {
  async register(data) {
    const name = data.name?.trim();
    const email = data.email?.trim().toLowerCase();
    const password = data.password;

    if (!name || !email || !password) {
      throw new AppError(
        "Name, email and password are required",
        400
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new AppError("Invalid email address", 400);
    }

    if (typeof password !== "string" || password.length < 12) {
      throw new AppError(
        "Password must contain at least 12 characters",
        400
      );
    }

    if (!jwtSecret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const existingUser = await userRepository.findByEmail(email);

    if (existingUser) {
      throw new AppError("Email is already registered", 409);
    }

    const passwordHash = await bcrypt.hash(password, 12);

    let user;

    try {
      user = await userRepository.create({
        name,
        email,
        passwordHash
      });
    } catch (error) {
      if (error.code === "23505") {
        throw new AppError("Email is already registered", 409);
      }

      throw error;
    }

    const token = generateAccessToken(user);
    const refreshToken = await createRefreshSession(user.id);

    return {
      user: sanitizeUser(user),
      token,
      refreshToken
    };
  },

  async login(data) {
    const email = data.email?.trim().toLowerCase();
    const password = data.password;

    if (!email || !password) {
      throw new AppError(
        "Email and password are required",
        400
      );
    }

    if (!jwtSecret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const user = await userRepository.findByEmail(email);

    if (!user) {
      throw new AppError("Invalid email or password", 401);
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatches) {
      throw new AppError("Invalid email or password", 401);
    }

    const token = generateAccessToken(user);
    const refreshToken = await createRefreshSession(user.id);

    return {
      user: sanitizeUser(user),
      token,
      refreshToken
    };
  },

  async refresh(refreshToken) {
    if (!refreshToken || typeof refreshToken !== "string") {
      throw new AppError("Refresh token required", 401);
    }

    if (!jwtSecret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const newRefreshToken = generateRefreshToken();

    const result = await refreshSessionRepository.rotate(
      hashRefreshToken(refreshToken),
      {
        tokenHash: hashRefreshToken(newRefreshToken),
        expiresAt: getRefreshTokenExpiration()
      }
    );

    if (result.status === "reused") {
      throw new AppError(
        "Refresh token reuse detected. Please log in again.",
        401
      );
    }

    if (result.status !== "rotated") {
      throw new AppError("Invalid or expired refresh token", 401);
    }

    const user = await userRepository.findById(
      result.session.user_id
    );

    if (!user) {
      await refreshSessionRepository.revoke(
        hashRefreshToken(newRefreshToken)
      );

      throw new AppError("Invalid or expired refresh token", 401);
    }

    return {
      user: sanitizeUser(user),
      token: generateAccessToken(user),
      refreshToken: newRefreshToken
    };
  },

  async logout(refreshToken) {
    if (!refreshToken || typeof refreshToken !== "string") {
      return;
    }

    await refreshSessionRepository.revoke(
      hashRefreshToken(refreshToken)
    );
  }
};
