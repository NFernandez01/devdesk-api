import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

const marker = `ntf${crypto.randomUUID().slice(0, 8)}`;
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

const inbox = async (key, query = "") => (await request(`/notifications${query}`, { token: tokens[key] })).body;

before(async () => {
  await createUser("admin", "admin");
  await createUser("user", "user");
  await createUser("tech", "technician");
  await createUser("tech2", "technician");

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const created = await request("/incidents", {
    token: tokens.user,
    method: "POST",
    body: { title: `${marker} printer`, description: "It does not print", priority: "low" }
  });

  incidentId = String(created.body.data.id);
});

after(async () => {
  try {
    // Borrar el incidente y las cuentas borra sus notificaciones (cascade).
    await pool.query("DELETE FROM incidents WHERE id = $1", [incidentId]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::BIGINT[])", [Object.values(ids)]);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("Assigning an incident notifies the technician and the creator, not the admin", async () => {
  assert.equal((await request(`/incidents/${incidentId}/assign`, { token: tokens.admin, method: "PATCH", body: { technicianId: Number(ids.tech) } })).status, 200);

  const tech = await inbox("tech");
  const user = await inbox("user");
  const admin = await inbox("admin");

  assert.equal(tech.unreadCount, 1);
  assert.equal(tech.data[0].type, "incident.assigned");
  assert.equal(tech.data[0].incident_id, incidentId);
  assert.equal(tech.data[0].incident_title, `${marker} printer`);
  assert.equal(tech.data[0].actor_name, `${marker} admin`);
  assert.deepEqual(tech.data[0].data, { technicianId: ids.tech, technicianName: `${marker} tech`, previousTechnicianId: null });
  assert.equal(tech.data[0].read_at, null);

  assert.equal(user.unreadCount, 1);
  assert.equal(admin.unreadCount, 0);

  // Reasignar al mismo técnico no genera avisos nuevos.
  await request(`/incidents/${incidentId}/assign`, { token: tokens.admin, method: "PATCH", body: { technicianId: Number(ids.tech) } });
  assert.equal((await inbox("tech")).unreadCount, 1);
});

test("A status change notifies the creator and the technician, except whoever made it", async () => {
  // Lo cambia el técnico: avisa solo al creador.
  await request(`/incidents/${incidentId}/status`, { token: tokens.tech, method: "PATCH", body: { status: "in_progress" } });

  const user = await inbox("user");
  assert.equal(user.unreadCount, 2);
  assert.equal(user.data[0].type, "incident.status_changed");
  assert.deepEqual(user.data[0].data, { from: "open", to: "in_progress" });
  assert.equal(user.data[0].actor_name, `${marker} tech`);
  assert.equal((await inbox("tech")).unreadCount, 1);

  // Lo cambia el admin: avisa al creador y al técnico.
  await request(`/incidents/${incidentId}/status`, { token: tokens.admin, method: "PATCH", body: { status: "resolved" } });
  assert.equal((await inbox("user")).unreadCount, 3);
  assert.equal((await inbox("tech")).unreadCount, 2);

  // Mismo estado otra vez: sin avisos.
  await request(`/incidents/${incidentId}/status`, { token: tokens.admin, method: "PATCH", body: { status: "resolved" } });
  assert.equal((await inbox("user")).unreadCount, 3);

  // Un técnico al que no le corresponde no recibe nada.
  assert.equal((await inbox("tech2")).unreadCount, 0);
});

test("Users can list unread, count, and mark their own notifications as read", async () => {
  const count = await request("/notifications/unread-count", { token: tokens.user });
  assert.equal(count.status, 200);
  assert.equal(count.body.unreadCount, 3);

  const page = await inbox("user", "?limit=2");
  assert.equal(page.data.length, 2);
  assert.equal(page.pagination.totalItems, 3);
  assert.equal(page.pagination.totalPages, 2);

  const [first] = page.data;
  const marked = await request(`/notifications/${first.id}/read`, { token: tokens.user, method: "PATCH" });
  assert.equal(marked.status, 200);
  assert.ok(marked.body.data.read_at);

  const unread = await inbox("user", "?unread=true");
  assert.equal(unread.unreadCount, 2);
  assert.equal(unread.pagination.totalItems, 2);
  assert.ok(unread.data.every((item) => item.read_at === null));

  // Marcarla de nuevo no cambia la fecha de lectura.
  const again = await request(`/notifications/${first.id}/read`, { token: tokens.user, method: "PATCH" });
  assert.equal(again.body.data.read_at, marked.body.data.read_at);

  const all = await request("/notifications/read-all", { token: tokens.user, method: "POST" });
  assert.equal(all.body.updated, 2);
  assert.equal((await inbox("user")).unreadCount, 0);
});

test("Nobody can read or mark someone else's notifications", async () => {
  const [techNotification] = (await inbox("tech")).data;

  // Otro usuario intenta marcarla: 404, y sigue sin leer.
  assert.equal((await request(`/notifications/${techNotification.id}/read`, { token: tokens.user, method: "PATCH" })).status, 404);
  assert.equal((await inbox("tech")).data.find((item) => item.id === techNotification.id).read_at, null);

  // "Marcar todas" solo afecta a las propias.
  await request("/notifications/read-all", { token: tokens.admin, method: "POST" });
  assert.equal((await inbox("tech")).unreadCount, 2);

  assert.equal((await request("/notifications/abc/read", { token: tokens.user, method: "PATCH" })).status, 400);
  assert.equal((await request("/notifications/999999999/read", { token: tokens.user, method: "PATCH" })).status, 404);
  assert.equal((await request("/notifications?limit=500", { token: tokens.user })).status, 400);
  assert.equal((await request("/notifications?unread=yes", { token: tokens.user })).status, 400);
  assert.equal((await fetch(`${baseUrl}/notifications`)).status, 401);
});

test("Reassigning notifies the previous technician too", async () => {
  const before = { tech: (await inbox("tech")).unreadCount, tech2: (await inbox("tech2")).unreadCount, user: (await inbox("user")).unreadCount };

  await request(`/incidents/${incidentId}/assign`, { token: tokens.admin, method: "PATCH", body: { technicianId: Number(ids.tech2) } });

  const tech = await inbox("tech");
  assert.equal(tech.unreadCount, before.tech + 1);
  assert.equal(tech.data[0].type, "incident.assigned");
  assert.deepEqual(tech.data[0].data, { technicianId: ids.tech2, technicianName: `${marker} tech2`, previousTechnicianId: ids.tech });
  assert.equal((await inbox("tech2")).unreadCount, before.tech2 + 1);
  assert.equal((await inbox("user")).unreadCount, before.user + 1);
});
