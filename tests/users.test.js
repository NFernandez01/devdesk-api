import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

const uniqueSuffix = `${Date.now()}-${crypto.randomUUID()}`;

let server;
let baseUrl;
let adminId;
let userId;
let adminToken;
let userToken;
let createdUserIds = [];

function createToken(id, role) {
  return jwt.sign(
    {
      sub: String(id),
      role
    },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );
}

async function createTestUser(name, email, role) {
  const result = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ($1, $2, $3, $4)
      RETURNING id, role;
    `,
    [name, email, "integration-test-hash", role]
  );

  createdUserIds.push(result.rows[0].id);

  return result.rows[0];
}

async function request(path, options = {}, token = adminToken) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
}

before(async () => {
  const admin = await createTestUser(
    "Users Integration Admin",
    `users-admin-${uniqueSuffix}@devdesk.local`,
    "admin"
  );

  adminId = admin.id;
  adminToken = createToken(admin.id, admin.role);

  const user = await createTestUser(
    "Users Integration User",
    `users-user-${uniqueSuffix}@devdesk.local`,
    "user"
  );

  userId = user.id;
  userToken = createToken(user.id, user.role);

  server = app.listen(0);

  await new Promise((resolve) => {
    server.once("listening", resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    if (createdUserIds.length > 0) {
      await pool.query(
        "DELETE FROM users WHERE id = ANY($1::BIGINT[])",
        [createdUserIds]
      );
    }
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

test("Users API integration", async () => {
  // 1. Reject requests without authentication.
  const unauthenticatedResponse = await fetch(`${baseUrl}/users`);

  assert.equal(unauthenticatedResponse.status, 401);

  // 2. Reject access from a regular user.
  const forbiddenResponse = await request(
    "/users",
    {},
    userToken
  );

  assert.equal(forbiddenResponse.status, 403);

  // 3. Allow administrators to list users.
  const listResponse = await request("/users");

  assert.equal(listResponse.status, 200);

  const listBody = await listResponse.json();

  assert.equal(listBody.success, true);
  assert.ok(Array.isArray(listBody.data));

  const listedUser = listBody.data.find(
    (item) => String(item.id) === String(userId)
  );

  assert.ok(listedUser);
  assert.equal(listedUser.role, "user");
  assert.equal(Object.hasOwn(listedUser, "password_hash"), false);

  // 4. Reject invalid roles when creating users.
  const invalidRoleResponse = await request("/users", {
    method: "POST",
    body: JSON.stringify({
      name: "Invalid Role User",
      email: `invalid-role-${uniqueSuffix}@devdesk.local`,
      password: "DevDeskTestPassword2026!",
      role: "superadmin"
    })
  });

  assert.equal(invalidRoleResponse.status, 400);

  // 5. Reject an empty request body.
  const emptyBodyResponse = await request("/users", {
    method: "POST",
    body: JSON.stringify({})
  });

  assert.equal(emptyBodyResponse.status, 400);

  // 6. Reject non-string user fields.
  const invalidNameResponse = await request("/users", {
    method: "POST",
    body: JSON.stringify({
      name: 123,
      email: `invalid-name-${uniqueSuffix}@devdesk.local`,
      password: "DevDeskTestPassword2026!",
      role: "user"
    })
  });

  assert.equal(invalidNameResponse.status, 400);

  // 7. Reject non-string roles.
  const invalidRoleTypeResponse = await request("/users", {
    method: "POST",
    body: JSON.stringify({
      name: "Invalid Role Type User",
      email: `invalid-role-type-${uniqueSuffix}@devdesk.local`,
      password: "DevDeskTestPassword2026!",
      role: 123
    })
  });

  assert.equal(invalidRoleTypeResponse.status, 400);

  // 8. Create a user with the technician role.
  const newEmail = `created-user-${uniqueSuffix}@devdesk.local`;

  const createResponse = await request("/users", {
    method: "POST",
    body: JSON.stringify({
      name: "Created Integration User",
      email: newEmail,
      password: "DevDeskTestPassword2026!",
      role: "technician"
    })
  });

  assert.equal(createResponse.status, 201);

  const createBody = await createResponse.json();

  assert.equal(createBody.success, true);
  assert.equal(createBody.data.email, newEmail);
  assert.equal(createBody.data.role, "technician");
  assert.equal(
    Object.hasOwn(createBody.data, "password_hash"),
    false
  );

  createdUserIds.push(createBody.data.id);

  // 6. Reject duplicate email addresses.
  const duplicateResponse = await request("/users", {
    method: "POST",
    body: JSON.stringify({
      name: "Duplicate Integration User",
      email: newEmail,
      password: "DevDeskTestPassword2026!",
      role: "user"
    })
  });

  assert.equal(duplicateResponse.status, 409);

  // 7. Reject passwords shorter than 12 characters.
  const shortPasswordResponse = await request("/users", {
    method: "POST",
    body: JSON.stringify({
      name: "Short Password User",
      email: `short-password-${uniqueSuffix}@devdesk.local`,
      password: "short",
      role: "user"
    })
  });

  assert.equal(shortPasswordResponse.status, 400);

  // 8. Change a user's role.
  const updateResponse = await request(
    `/users/${userId}/role`,
    {
      method: "PATCH",
      body: JSON.stringify({
        role: "technician"
      })
    }
  );

  assert.equal(updateResponse.status, 200);

  const updateBody = await updateResponse.json();

  assert.equal(updateBody.success, true);
  assert.equal(String(updateBody.data.id), String(userId));
  assert.equal(updateBody.data.role, "technician");

  // 9. The old token must use the current database role.
  const staleTokenResponse = await request(
    "/users",
    {},
    userToken
  );

  assert.equal(staleTokenResponse.status, 403);

  // 10. Reject self-demotion by the administrator.
  const selfDemotionResponse = await request(
    `/users/${adminId}/role`,
    {
      method: "PATCH",
      body: JSON.stringify({
        role: "user"
      })
    }
  );

  assert.equal(selfDemotionResponse.status, 403);
});

