import { test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

import app from "../src/app.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";
import { allowedOrigins } from "../src/config/allowed-origins.js";
import { jwtSecret } from "../src/config/secrets.js";
import { authRateLimitRepository } from "../src/repositories/auth-rate-limit.repository.js";
import { userRepository } from "../src/repositories/user.repository.js";

test("profile changes require authentication; password changes require the current password", async (t) => {
  const originalPassword = "OriginalPassword2026!";
  const newPassword = "UpdatedPassword2026!";
  const user = {
    id: "123",
    name: "Original",
    email: "original@example.com",
    role: "user",
    is_active: true,
    password_hash: await bcrypt.hash(originalPassword, 4)
  };
  let hits = 0;
  t.mock.method(userRepository, "findById", async (id) => id === user.id ? user : null);
  t.mock.method(userRepository, "findCredentialsById", async (id) => id === user.id ? user : null);
  t.mock.method(userRepository, "updateProfile", async (id, data, expectedHash) => {
    assert.equal(id, user.id);
    if (data.passwordHash && expectedHash !== user.password_hash) return null;
    if (!data.passwordHash) assert.equal(expectedHash, null);
    if (data.email === "taken@example.com") throw Object.assign(new Error("duplicate"), { code: "23505" });
    if (data.name !== null) user.name = data.name;
    if (data.email !== null) user.email = data.email;
    if (data.passwordHash) user.password_hash = data.passwordHash;
    return user;
  });
  t.mock.method(authRateLimitRepository, "hit", async (key) => {
    assert.equal(key, "profile:user:123");
    return { hits: ++hits, retry_after_seconds: 900 };
  });
  t.mock.method(authRateLimitRepository, "deleteExpired", async () => {});

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const token = jwt.sign({ sub: user.id, role: user.role }, jwtSecret, {
    algorithm: JWT_OPTIONS.algorithm,
    issuer: JWT_OPTIONS.issuer,
    audience: JWT_OPTIONS.audience,
    expiresIn: "5m"
  });
  const url = `http://127.0.0.1:${server.address().port}/auth/profile`;
  const body = { name: " New Name ", email: " New@Example.com " };
  async function request(data, authenticated = true) {
    const response = await fetch(url, {
      method: "PATCH",
      headers: {
        Origin: allowedOrigins[0],
        "Content-Type": "application/json",
        ...(authenticated ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(data)
    });
    return { status: response.status, body: await response.json() };
  }

  assert.equal((await request(body, false)).status, 401);
  assert.equal((await request({ ...body, currentPassword: "wrong", newPassword })).status, 403);
  assert.equal(user.name, "Original");
  assert.equal((await request({ ...body, newPassword: "short" })).status, 400);
  assert.equal((await request({ newPassword })).status, 400);
  assert.equal((await request({ currentPassword: originalPassword })).status, 400);
  assert.equal((await request({ ...body, email: "taken@example.com" })).status, 409);

  const updated = await request(body);
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.body.data, {
    id: "123", name: "New Name", email: "new@example.com", role: "user", locale: null, is_active: true
  });
  assert.ok(await bcrypt.compare(originalPassword, user.password_hash));

  const changedPassword = await request({ currentPassword: originalPassword, newPassword });
  assert.equal(changedPassword.status, 200);
  assert.equal(user.name, "New Name");
  assert.equal(user.email, "new@example.com");
  assert.ok(await bcrypt.compare(newPassword, user.password_hash));
  assert.equal((await request({ currentPassword: originalPassword, newPassword })).status, 403);
  assert.equal((await request(body)).status, 200);

  while (hits < 10) await request(body);
  assert.equal((await request(body)).status, 429);
});
