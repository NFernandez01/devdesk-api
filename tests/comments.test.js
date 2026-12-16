import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

const marker = `cmt${crypto.randomUUID().slice(0, 8)}`;
const ids = {};
const tokens = {};
let incidentId;
let server;
let baseUrl;

async function createUser(key, role) {
  const result = await pool.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, 'not-a-real-hash', $3) RETURNING id;`,
    [`${marker} ${key}`, `${marker}.${key}@devdesk.local`, role]
  );

  ids[key] = String(result.rows[0].id);
  tokens[key] = jwt.sign({ sub: ids[key], role }, process.env.JWT_SECRET, {
    expiresIn: "5m",
    ...JWT_OPTIONS
  });
}

async function request(path, { token, method = "GET", body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  return { status: response.status, body: await response.json() };
}

const comments = (key) => request(`/incidents/${incidentId}/comments`, { token: tokens[key] });

const comment = (key, body) =>
  request(`/incidents/${incidentId}/comments`, { token: tokens[key], method: "POST", body: { body } });

const unread = async (key) =>
  (await request("/notifications?unread=true", { token: tokens[key] })).body;

before(async () => {
  await createUser("admin", "admin");
  await createUser("user", "user");
  await createUser("other", "user");
  await createUser("tech", "technician");
  await createUser("tech2", "technician");

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const created = await request("/incidents", {
    token: tokens.user,
    method: "POST",
    body: { title: `${marker} vpn`, description: "The VPN keeps disconnecting" }
  });

  incidentId = String(created.body.data.id);

  await request(`/incidents/${incidentId}/assign`, {
    token: tokens.admin,
    method: "PATCH",
    body: { technicianId: Number(ids.tech) }
  });

  // Empezar con las bandejas vacías: la asignación ya generó avisos.
  await pool.query("DELETE FROM notifications WHERE incident_id = $1", [incidentId]);
});

after(async () => {
  try {
    // Borrar el incidente borra sus comentarios y avisos (cascade).
    await pool.query("DELETE FROM incidents WHERE id = $1", [incidentId]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::BIGINT[])", [Object.values(ids)]);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("A new incident has no comments", async () => {
  const result = await comments("user");

  assert.equal(result.status, 200);
  assert.equal(result.body.total, 0);
  assert.deepEqual(result.body.data, []);
});

test("The creator comments and the technician is notified", async () => {
  const result = await comment("user", "  It drops every 10 minutes.\nSince Monday.  ");

  assert.equal(result.status, 201);
  assert.equal(result.body.data.incident_id, incidentId);
  assert.equal(result.body.data.author_id, ids.user);
  assert.equal(result.body.data.author_name, `${marker} user`);
  assert.equal(result.body.data.author_role, "user");
  assert.equal(result.body.data.body, "It drops every 10 minutes.\nSince Monday.");

  const tech = await unread("tech");
  assert.equal(tech.unreadCount, 1);
  assert.equal(tech.data[0].type, "incident.commented");
  assert.equal(tech.data[0].actor_name, `${marker} user`);
  assert.deepEqual(tech.data[0].data, {
    commentId: result.body.data.id,
    excerpt: "It drops every 10 minutes.\nSince Monday."
  });

  // Quien comenta no recibe su propio aviso.
  assert.equal((await unread("user")).unreadCount, 0);
});

test("The technician and the admin reply; everyone with access sees the thread in order", async () => {
  assert.equal((await comment("tech", "Which VPN client version?")).status, 201);
  assert.equal((await comment("admin", "x".repeat(300))).status, 201);

  for (const key of ["user", "tech", "admin"]) {
    const result = await comments(key);

    assert.equal(result.status, 200);
    assert.equal(result.body.total, 3);
    assert.deepEqual(
      result.body.data.map((c) => c.author_id),
      [ids.user, ids.tech, ids.admin]
    );
  }

  // El comentario del admin avisa al creador y al técnico, con un extracto.
  const user = await unread("user");
  assert.equal(user.unreadCount, 2);
  assert.equal(user.data[0].data.excerpt.length, 140);
  assert.ok(user.data[0].data.excerpt.endsWith("…"));
  assert.equal((await unread("tech")).unreadCount, 2);
  assert.equal((await unread("admin")).unreadCount, 0);
});

test("Users without access get 404 when reading or commenting", async () => {
  for (const key of ["other", "tech2"]) {
    assert.equal((await comments(key)).status, 404);
    assert.equal((await comment(key, "Hello")).status, 404);
  }

  const count = await pool.query(
    "SELECT COUNT(*)::int AS n FROM incident_comments WHERE incident_id = $1",
    [incidentId]
  );
  assert.equal(count.rows[0].n, 3);
});

test("Missing incidents and invalid IDs are rejected", async () => {
  const missing = await request("/incidents/999999999999/comments", { token: tokens.admin });
  assert.equal(missing.status, 404);

  const invalid = await request("/incidents/abc/comments", { token: tokens.admin });
  assert.equal(invalid.status, 400);

  const noToken = await fetch(`${baseUrl}/incidents/${incidentId}/comments`);
  assert.equal(noToken.status, 401);
});

test("Empty, too long or non-text comments are rejected", async () => {
  for (const body of ["", "   ", "x".repeat(5001), 42, null, "bad\u0000char"]) {
    const result = await comment("user", body);
    assert.equal(result.status, 400, `expected 400 for ${JSON.stringify(body)}`);
  }

  const noBody = await request(`/incidents/${incidentId}/comments`, {
    token: tokens.user,
    method: "POST",
    body: {}
  });
  assert.equal(noBody.status, 400);
});

test("A closed incident can be read but not commented", async () => {
  await request(`/incidents/${incidentId}/status`, {
    token: tokens.admin,
    method: "PATCH",
    body: { status: "closed" }
  });

  const result = await comment("user", "One more thing");
  assert.equal(result.status, 409);

  assert.equal((await comments("user")).body.total, 3);
});
