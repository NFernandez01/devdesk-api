import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID
} from "node:crypto";

import { jwtSecret, refreshRotationSecret } from "../config/secrets.js";
import { JWT_OPTIONS } from "../config/jwt.js";
import { userRepository } from "../repositories/user.repository.js";
import { refreshSessionRepository } from "../repositories/refresh-session.repository.js";
import { AppError } from "../utils/app-error.js";
import { LIMITS, parseLocale, requireEmail, requireNewPassword, requireText, validateNewUser } from "../utils/validation.js";

const ACCESS_TOKEN_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "15m";
// Inactividad: sin usar la app durante 7 días, la sesión vence.
const REFRESH_TOKEN_TTL_DAYS = 7;
// Duración máxima: aunque se use todos los días, a los 30 días del login
// hay que volver a ingresar la contraseña.
const SESSION_MAX_LIFETIME_DAYS = 30;
// Proporción de logins/refresh que aprovechan para borrar sesiones vencidas.
const SESSION_CLEANUP_PROBABILITY = 0.01;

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
      expiresIn: ACCESS_TOKEN_EXPIRES_IN,
      algorithm: JWT_OPTIONS.algorithm,
      issuer: JWT_OPTIONS.issuer,
      audience: JWT_OPTIONS.audience
    }
  );
}

function generateRefreshToken() {
  return randomBytes(64).toString("base64url");
}

function deriveRefreshToken(previousToken) {
  if (!refreshRotationSecret) {
    throw new Error("REFRESH_ROTATION_SECRET is not configured");
  }

  return createHmac("sha512", refreshRotationSecret)
    .update(previousToken)
    .digest("base64url");
}

function hashRefreshToken(token) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

function daysFromNow(days) {
  const date = new Date();

  date.setDate(date.getDate() + days);

  return date;
}

function getRefreshTokenExpiration() {
  return daysFromNow(REFRESH_TOKEN_TTL_DAYS);
}

async function cleanupExpiredSessionsSometimes() {
  if (Math.random() >= SESSION_CLEANUP_PROBABILITY) {
    return;
  }

  try {
    await refreshSessionRepository.deleteExpired();
  } catch (error) {
    // La limpieza es de mantenimiento: si falla, no debe romper el login.
    console.error("Expired refresh session cleanup failed:", error);
  }
}

async function createRefreshSession(userId) {
  const refreshToken = generateRefreshToken();

  await refreshSessionRepository.create({
    userId,
    familyId: randomUUID(),
    tokenHash: hashRefreshToken(refreshToken),
    expiresAt: getRefreshTokenExpiration(),
    absoluteExpiresAt: daysFromNow(SESSION_MAX_LIFETIME_DAYS)
  });

  await cleanupExpiredSessionsSometimes();

  return refreshToken;
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    // Idioma elegido ("es", "en") o null si nunca eligió.
    locale: user.locale ?? null
  };
}

export const authService = {
  /**
   * Preferencias de la interfaz (por ahora, el idioma). No pide contraseña:
   * no cambia nada sensible de la cuenta.
   */
  async updatePreferences(userId, data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new AppError("Invalid preferences", 400);
    }

    const locale = parseLocale(data.locale);

    if (!locale) {
      throw new AppError("locale is required", 400, { code: "INVALID_LOCALE" });
    }

    const updated = await userRepository.updateLocale(userId, locale);

    if (!updated) {
      throw new AppError("User account is inactive or unavailable", 401, { code: "ACCOUNT_INACTIVE" });
    }

    return { ...sanitizeUser(updated), is_active: updated.is_active };
  },

  async updateProfile(userId, data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new AppError("Invalid profile data", 400);
    }

    const hasProfileData = data.name !== undefined || data.email !== undefined;
    const name = hasProfileData ? requireText(data.name, "Name", { max: LIMITS.userName }) : null;
    const email = hasProfileData ? requireEmail(data.email) : null;
    const newPassword = data.newPassword === undefined ? null : requireNewPassword(data.newPassword);
    if (!hasProfileData && !newPassword) {
      throw new AppError("Profile data or a new password is required", 400);
    }
    let expectedPasswordHash = null;
    if (newPassword) {
      if (typeof data.currentPassword !== "string" || !data.currentPassword) {
        throw new AppError("Current password is required", 400, { code: "CURRENT_PASSWORD_REQUIRED" });
      }

      const user = await userRepository.findCredentialsById(userId);
      if (!user || !(await bcrypt.compare(data.currentPassword, user.password_hash))) {
        throw new AppError("Current password is incorrect", 403, { code: "CURRENT_PASSWORD_INCORRECT" });
      }
      expectedPasswordHash = user.password_hash;
    }
    const passwordHash = newPassword ? await bcrypt.hash(newPassword, 12) : null;

    try {
      const updated = await userRepository.updateProfile(
        userId, { name, email, passwordHash }, expectedPasswordHash
      );
      if (!updated) {
        throw new AppError("Account changed. Please try again.", 409, { code: "ACCOUNT_CHANGED" });
      }
      return { ...sanitizeUser(updated), is_active: updated.is_active };
    } catch (error) {
      if (error.code === "23505") {
        throw new AppError("Email is already registered", 409, { code: "EMAIL_TAKEN" });
      }
      throw error;
    }
  },

  async register(data) {
    // Mismas reglas que el alta de usuarios por un administrador.
    const { name, email, password } = validateNewUser(data);
    // Idioma que tenía la pantalla de registro (opcional).
    const locale = parseLocale(data.locale);

    if (!jwtSecret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const existingUser = await userRepository.findByEmail(email);

    if (existingUser) {
      throw new AppError("Email is already registered", 409, { code: "EMAIL_TAKEN" });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    let user;

    try {
      user = await userRepository.create({
        name,
        email,
        passwordHash,
        locale
      });
    } catch (error) {
      if (error.code === "23505") {
        throw new AppError("Email is already registered", 409, { code: "EMAIL_TAKEN" });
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
    // En el login no se aplican las reglas de contraseña nueva (largo
    // mínimo y máximo): solo se exige que lleguen dos textos.
    if (
      typeof data?.email !== "string" ||
      typeof data?.password !== "string"
    ) {
      throw new AppError("Email and password are required", 400, { code: "CREDENTIALS_REQUIRED" });
    }

    const email = data.email.trim().toLowerCase();
    const password = data.password;

    if (!email || !password) {
      throw new AppError("Email and password are required", 400, { code: "CREDENTIALS_REQUIRED" });
    }

    if (!jwtSecret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const user = await userRepository.findByEmail(email);

    if (!user) {
      throw new AppError("Invalid email or password", 401, { code: "INVALID_CREDENTIALS" });
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatches || !user.is_active) {
      throw new AppError("Invalid email or password", 401, { code: "INVALID_CREDENTIALS" });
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
      throw new AppError("Refresh token required", 401, { code: "SESSION_EXPIRED" });
    }

    if (!jwtSecret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const newRefreshToken = deriveRefreshToken(refreshToken);
    const newRefreshTokenHash = hashRefreshToken(newRefreshToken);

    const result = await refreshSessionRepository.rotate(
      hashRefreshToken(refreshToken),
      {
        tokenHash: newRefreshTokenHash,
        expiresAt: getRefreshTokenExpiration()
      }
    );

    if (result.status === "reused") {
      throw new AppError("Refresh token reuse detected. Please log in again.", 401, { code: "SESSION_EXPIRED" });
    }

    if (
      result.status !== "rotated" &&
      result.status !== "replayed"
    ) {
      throw new AppError("Invalid or expired refresh token", 401, { code: "SESSION_EXPIRED" });
    }

    if (result.status === "rotated") {
      await cleanupExpiredSessionsSometimes();
    }

    if (result.session.token_hash !== newRefreshTokenHash) {
      throw new Error("Refresh token rotation integrity check failed");
    }

    const user = await userRepository.findById(
      result.session.user_id
    );

    if (!user) {
      await refreshSessionRepository.revoke(
        newRefreshTokenHash
      );

      throw new AppError("Invalid or expired refresh token", 401, { code: "SESSION_EXPIRED" });
    }

    if (!user.is_active) {
      await refreshSessionRepository.revokeAllForUser(user.id);

      throw new AppError("Invalid or expired refresh token", 401, { code: "SESSION_EXPIRED" });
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
