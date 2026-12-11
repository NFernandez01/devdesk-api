
import "dotenv/config";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

import { userRepository } from "../repositories/user.repository.js";
import { AppError } from "../utils/app-error.js";

function generateToken(user) {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET is not configured");
  }

  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role
    },
    secret,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || "1h"
    }
  );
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
      throw new AppError("Name, email and password are required", 400);
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new AppError("Invalid email address", 400);
    }

    if (password.length < 12) {
      throw new AppError("Password must contain at least 12 characters", 400);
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
      // Protección adicional ante registros simultáneos.
      if (error.code === "23505") {
        throw new AppError("Email is already registered", 409);
      }

      throw error;
    }

    return {
      user: sanitizeUser(user),
      token: generateToken(user)
    };
  },

  async login(data) {
    const email = data.email?.trim().toLowerCase();
    const password = data.password;

    if (!email || !password) {
      throw new AppError("Email and password are required", 400);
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

    return {
      user: sanitizeUser(user),
      token: generateToken(user)
    };
  }
};
