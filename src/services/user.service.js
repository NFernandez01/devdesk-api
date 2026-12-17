import bcrypt from "bcrypt";

import { userRepository } from "../repositories/user.repository.js";
import { refreshSessionRepository } from "../repositories/refresh-session.repository.js";
import { AppError } from "../utils/app-error.js";
import {
  buildPagination,
  parseId,
  parseOption,
  parsePagination,
  parseSearch,
  validateNewUser
} from "../utils/validation.js";

const ALLOWED_ROLES = ["user", "technician", "admin"];
export const userService = {
  async listUsers(query = {}) {
    const pagination = parsePagination(query);

    const filters = {
      search: parseSearch(query.search),
      role: parseOption(query.role, "role filter", ALLOWED_ROLES),
      status: parseOption(query.status, "status filter", ["active", "inactive"])
    };

    const [page, summary] = await Promise.all([
      userRepository.findPage({
        ...filters,
        limit: pagination.limit,
        offset: pagination.offset
      }),
      userRepository.summary()
    ]);

    return {
      data: page.data,
      pagination: buildPagination(page.total, pagination),
      summary
    };
  },

  async createUser(data, audit = null) {
    const { name, email, password } = validateNewUser(data);

    const role = data.role ?? "user";

    if (
      typeof role !== "string" ||
      !ALLOWED_ROLES.includes(role)
    ) {
      throw new AppError("Invalid user role", 400);
    }

    const existingUser = await userRepository.findByEmail(email);

    if (existingUser) {
      throw new AppError("Email is already registered", 409, { code: "EMAIL_TAKEN" });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    try {
      return await userRepository.create({
        name,
        email,
        passwordHash,
        role
      }, audit);
    } catch (error) {
      if (error.code === "23505") {
        throw new AppError("Email is already registered", 409, { code: "EMAIL_TAKEN" });
      }

      throw error;
    }
  },

  async updateUserRole(id, role, requesterId, audit = null) {
    id = parseId(id, "user ID");

    if (
      typeof role !== "string" ||
      !ALLOWED_ROLES.includes(role)
    ) {
      throw new AppError("Invalid user role", 400);
    }

    if (String(id) === String(requesterId) && role !== "admin") {
      throw new AppError("You cannot change your own administrator role", 403, { code: "OWN_ROLE_CHANGE" });
    }

    try {
      const user = await userRepository.updateRole(id, role, audit);

      if (!user) {
        throw new AppError("User not found", 404, { code: "USER_NOT_FOUND" });
      }

      return user;
    } catch (error) {
      if (error.code === "LAST_ADMIN") {
        throw new AppError("The last active administrator cannot be demoted", 409, { code: "LAST_ADMIN_DEMOTE" });
      }

      throw error;
    }
  },

  async updateUserStatus(id, isActive, requesterId, audit = null) {
    id = parseId(id, "user ID");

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
      throw new AppError("You cannot deactivate your own account", 403, { code: "OWN_ACCOUNT_DEACTIVATION" });
    }

    try {
      const user = await userRepository.updateStatus(id, isActive, audit);

      if (!user) {
        throw new AppError("User not found", 404, { code: "USER_NOT_FOUND" });
      }

      if (!isActive) {
        await refreshSessionRepository.revokeAllForUser(user.id);
      }

      return user;
    } catch (error) {
      if (error.code === "LAST_ACTIVE_ADMIN") {
        throw new AppError("The last active administrator cannot be deactivated", 409, { code: "LAST_ADMIN_DEACTIVATE" });
      }

      throw error;
    }
  }
};
