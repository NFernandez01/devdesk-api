import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";
import { clearRateLimits } from "./helpers/rate-limit.js";
import { userRepository } from "../src/repositories/user.repository.js";

const uniqueSuffix = crypto.randomUUID();
const allowedOrigin =
  process.env.FRONTEND_ORIGIN || "http://localhost:5173";

const testPassword = "DevDeskStatusTest2026!";

let server;
let baseUrl;
let adminId;
let secondAdminId;
let userId;
let adminToken;
let userToken;

function createToken(id, role) {
  return jwt.sign(
    { sub: String(id), role },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );
}

async function createUser(name, role) {
  const passwordHash = await bcrypt.hash(testPassword, 4);

  const result = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ($1, $2, $3, $4)
      RETURNING id, role;
    `,
    [
      name,
      `${name.toLowerCase().replace(/\s+/g, "-")}-${uniqueSuffix}@devdesk.local`,
      passwordHash,
      role
    ]
  );

  return result.rows[0];
}

async function request(path, options = {}, token = adminToken) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: allowedOrigin,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
}

before(async () => {
  await clearRateLimits();

  const admin = await createUser("Status Admin", "admin");
  const secondAdmin = await createUser("Status Second Admin", "admin");
  const user = await createUser("Status User", "user");

  adminId = admin.id;
  secondAdminId = secondAdmin.id;
  userId = user.id;

  adminToken = createToken(adminId, "admin");
  userToken = createToken(userId, "user");

  server = app.listen(0);

  await new Promise((resolve) => {
    server.once("listening", resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    await pool.query(
      "DELETE FROM refresh_sessions WHERE user_id = ANY($1::BIGINT[])",
      [[adminId, secondAdminId, userId].filter(Boolean)]
    );

    await pool.query(
      "DELETE FROM users WHERE id = ANY($1::BIGINT[])",
      [[adminId, secondAdminId, userId].filter(Boolean)]
    );
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }

    await pool.end();
  }
});

test("User status lifecycle and administrator protection", async () => {
  // 1. An administrator cannot deactivate their own account.
  const selfDeactivateResponse = await request(
    `/users/${adminId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ is_active: false })
    }
  );

  assert.equal(selfDeactivateResponse.status, 403);

  // 2. Reject invalid status values.
  const invalidStatusResponse = await request(
    `/users/${userId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ is_active: "false" })
    }
  );

  assert.equal(invalidStatusResponse.status, 400);

  // 3. Create an active refresh session for the target user.
  const refreshTokenHash = crypto
    .createHash("sha256")
    .update(`status-test-${uniqueSuffix}`)
    .digest("hex");

  await pool.query(
    `
      INSERT INTO refresh_sessions (
        user_id,
        family_id,
        token_hash,
        expires_at
      )
      VALUES ($1, $2, $3, NOW() + INTERVAL '7 days');
    `,
    [userId, crypto.randomUUID(), refreshTokenHash]
  );

  // 4. Deactivate the target user.
  const deactivateResponse = await request(
    `/users/${userId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ is_active: false })
    }
  );

  assert.equal(deactivateResponse.status, 200);

  const deactivateBody = await deactivateResponse.json();

  assert.equal(deactivateBody.success, true);
  assert.equal(deactivateBody.data.is_active, false);

  // 5. Existing access tokens must stop working immediately.
  const inactiveAccessResponse = await request(
    "/users",
    {},
    userToken
  );

  assert.equal(inactiveAccessResponse.status, 401);

  // 6. All active refresh sessions must be revoked.
  const sessionResult = await pool.query(
    `
      SELECT revoked_at
      FROM refresh_sessions
      WHERE token_hash = $1;
    `,
    [refreshTokenHash]
  );

  assert.ok(sessionResult.rows[0].revoked_at);

  // 7. Reactivate the user.
  const reactivateResponse = await request(
    `/users/${userId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ is_active: true })
    }
  );

  assert.equal(reactivateResponse.status, 200);

  const reactivateBody = await reactivateResponse.json();

  assert.equal(reactivateBody.success, true);
  assert.equal(reactivateBody.data.is_active, true);

  // 8. The user can authenticate again after reactivation.
  const loginResponse = await request(
    "/auth/login",
    {
      method: "POST",
      headers: {},
      body: JSON.stringify({
        email: (
          await pool.query(
            "SELECT email FROM users WHERE id = $1",
            [userId]
          )
        ).rows[0].email,
        password: testPassword
      })
    },
    undefined
  );

  assert.equal(loginResponse.status, 200);

  // 9. Deactivate the second administrator.
  const secondAdminDeactivation = await userRepository.updateStatus(
    secondAdminId,
    false
  );

  assert.equal(secondAdminDeactivation.is_active, false);

  // 10. The last active administrator cannot be deactivated.
  await assert.rejects(
    userRepository.updateStatus(adminId, false),
    (error) => error.code === "LAST_ACTIVE_ADMIN"
  );

  // 11. The last active administrator cannot be demoted.
  await assert.rejects(
    userRepository.updateRole(adminId, "user"),
    (error) => error.code === "LAST_ADMIN"
  );
});
