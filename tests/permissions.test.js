import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

const suffix = crypto.randomUUID();
const ids = {};
const tokens = {};
let incidentId;
let server;
let baseUrl;

function sign(id, role) {
  return jwt.sign({ sub: String(id), role }, process.env.JWT_SECRET, {
    expiresIn: "5m",
    ...JWT_OPTIONS
  });
}

async function createUser(key, role, isActive = true) {
  const result = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role, is_active)
      VALUES ($1, $2, 'not-a-real-hash', $3, $4)
      RETURNING id;
    `,
    [`Permissions ${key}`, `permissions.${key}.${suffix}@devdesk.local`, role, isActive]
  );

  ids[key] = result.rows[0].id;
  tokens[key] = sign(ids[key], role);
}

async function request(path, { method = "GET", body, token } = {}) {
  const headers = { "Content-Type": "application/json" };

  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  return response;
}

async function withNodeEnv(value, callback) {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = value;

  try {
    return await callback();
  } finally {
    process.env.NODE_ENV = previous;
  }
}

before(async () => {
  await createUser("admin", "admin");
  await createUser("creator", "user");
  await createUser("assigned", "technician");
  await createUser("other", "technician");
  await createUser("inactive", "technician", false);

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const created = await request("/incidents", {
    method: "POST",
    token: tokens.creator,
    body: { title: "Permissions test", description: "d" }
  });

  incidentId = (await created.json()).data.id;

  const assigned = await request(`/incidents/${incidentId}/assign`, {
    method: "PATCH",
    token: tokens.admin,
    body: { technicianId: ids.assigned }
  });

  assert.equal(assigned.status, 200);
});

after(async () => {
  try {
    await pool.query("DELETE FROM incidents WHERE id = $1", [incidentId]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::BIGINT[])", [Object.values(ids)]);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("The assigned technician can see the incident detail; other technicians cannot", async () => {
  const assigned = await request(`/incidents/${incidentId}`, { token: tokens.assigned });
  assert.equal(assigned.status, 200);
  assert.equal((await assigned.json()).data.id, incidentId);

  const other = await request(`/incidents/${incidentId}`, { token: tokens.other });
  assert.equal(other.status, 404);

  const creator = await request(`/incidents/${incidentId}`, { token: tokens.creator });
  assert.equal(creator.status, 200);
});

test("Incidents cannot be assigned to an inactive technician", async () => {
  const response = await request(`/incidents/${incidentId}/assign`, {
    method: "PATCH",
    token: tokens.admin,
    body: { technicianId: ids.inactive }
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /inactive/i);

  const { rows } = await pool.query("SELECT assigned_to FROM incidents WHERE id = $1", [incidentId]);
  assert.equal(String(rows[0].assigned_to), String(ids.assigned));
});

test("API documentation is published only outside production", async () => {
  const devJson = await request("/api-docs.json");
  assert.equal(devJson.status, 200);

  await withNodeEnv("production", async () => {
    const json = await request("/api-docs.json");
    assert.equal(json.status, 404);
    assert.equal((await json.json()).message, "Route not found");

    const ui = await request("/api-docs/");
    assert.equal(ui.status, 404);
  });
});

test("Responses do not reveal the server technology and unknown routes return JSON", async () => {
  const health = await request("/health");
  assert.equal(health.headers.get("x-powered-by"), null);

  const unknown = await request("/does-not-exist");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get("x-powered-by"), null);
  assert.deepEqual(await unknown.json(), { success: false, message: "Route not found", code: "ROUTE_NOT_FOUND" });
});
