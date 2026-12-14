import bcrypt from "bcrypt";

import { userRepository } from "../repositories/user.repository.js";
import { refreshSessionRepository } from "../repositories/refresh-session.repository.js";
import { AppError } from "../utils/app-error.js";

const ALLOWED_ROLES = ["user", "technician", "admin"];
const MIN_PASSWORD_LENGTH = 12;

function validateUserData(data) {
  if (
    data === null ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    throw new AppError("Invalid user data", 400);
  }

  if (
    typeof data.name !== "string" ||
    typeof data.email !== "string" ||
    typeof data.password !== "string"
  ) {
    throw new AppError(
      "Name, email and password must be strings",
      400
    );
  }

  const name = data.name.trim();
  const email = data.email.trim().toLowerCase();
  const password = data.password;

  if (!name || !email || !password) {
    throw new AppError(
      "Name, email and password are required",
      400
    );
  }

  if (name.length > 100) {
    throw new AppError("Name must not exceed 100 characters", 400);
  }

  if (
    email.length > 150 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new AppError("Invalid email address", 400);
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError(
      "Password must contain at least 12 characters",
      400
    );
  }

  return { name, email, password };
}

function validateUserId(id) {
  if (!/^\d+$/.test(String(id))) {
    throw new AppError("Invalid user ID", 400);
  }
}

export const userService = {
  async listUsers() {
    return userRepository.findAll();
  },

  async createUser(data) {
    const { name, email, password } = validateUserData(data);

    const role = data.role ?? "user";

    if (
      typeof role !== "string" ||
      !ALLOWED_ROLES.includes(role)
    ) {
      throw new AppError("Invalid user role", 400);
    }

    const existingUser = await userRepository.findByEmail(email);

    if (existingUser) {
      throw new AppError("Email is already registered", 409);
    }

    const passwordHash = await bcrypt.hash(password, 12);

    try {
      return await userRepository.create({
        name,
        email,
        passwordHash,
        role
      });
    } catch (error) {
      if (error.code === "23505") {
        throw new AppError("Email is already registered", 409);
      }

      throw error;
    }
  },

  async updateUserRole(id, role, requesterId) {
    validateUserId(id);

    if (
      typeof role !== "string" ||
      !ALLOWED_ROLES.includes(role)
    ) {
      throw new AppError("Invalid user role", 400);
    }

    if (String(id) === String(requesterId) && role !== "admin") {
      throw new AppError(
        "You cannot change your own administrator role",
        403
      );
    }

    try {
      const user = await userRepository.updateRole(id, role);

      if (!user) {
        throw new AppError("User not found", 404);
      }

      return user;
    } catch (error) {
      if (error.code === "LAST_ADMIN") {
        throw new AppError(
          "The last active administrator cannot be demoted",
          409
        );
      }

      throw error;
    }
  },

  async updateUserStatus(id, isActive, requesterId) {
    validateUserId(id);

    if (typeof isActive !== "boolean") {
      throw new AppError(
        "is_active must be a boolean",
        400
      );
    }

    if (
      String(id) === String(requesterId) &&
      isActive === false
    ) {
      throw new AppError(
        "You cannot deactivate your own account",
        403
      );
    }

    try {
      const user = await userRepository.updateStatus(id, isActive);

      if (!user) {
        throw new AppError("User not found", 404);
      }

      if (!isActive) {
        await refreshSessionRepository.revokeAllForUser(user.id);
      }

      return user;
    } catch (error) {
      if (error.code === "LAST_ACTIVE_ADMIN") {
        throw new AppError(
          "The last active administrator cannot be deactivated",
          409
        );
      }

      throw error;
    }
  }
};
