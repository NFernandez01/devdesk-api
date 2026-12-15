import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

const marker = `aud${crypto.randomUUID().slice(0, 8)}`;
const ids = {};
const tokens = {};
const incidentIds = [];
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

async function request(path, { token = tokens.admin, method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  return { status: response.status, body: await response.json() };
}

// Registros de este test, del más nuevo al más viejo.
async function logsFor(targetType, targetId) {
  const { body } = await request(`/audit-logs?targetType=${targetType}&targetId=${targetId}&limit=100`);

  return body.data;
}

before(async () => {
  await createUser("admin", "admin");
  await createUser("user", "user");
  await createUser("tech", "technician");
  await createUser("tech2", "technician");

  const incident = await pool.query(
    `INSERT INTO incidents (title, description, priority, created_by)
     VALUES ($1, 'audit test', 'low', $2) RETURNING id;`,
    [`${marker} incident`, ids.user]
  );

  incidentIds.push(String(incident.rows[0].id));

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    await pool.query("DELETE FROM incidents WHERE id = ANY($1::BIGINT[])", [incidentIds]);
    // Las cuentas se pueden borrar aunque tengan registros: la auditoría
    // no tiene clave foránea y guarda el nombre del momento.
    await pool.query("DELETE FROM refresh_sessions WHERE user_id = ANY($1::BIGINT[])", [Object.values(ids)]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::BIGINT[])", [Object.values(ids)]);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("User administration actions are recorded with actor, values, IP and user agent", async () => {
  const created = await request("/users", {
    method: "POST",
    headers: { "User-Agent": "audit-test-agent" },
    body: { name: `${marker} new`, email: `${marker}.new@devdesk.local`, password: "a-long-enough-password", role: "user" }
  });

  assert.equal(created.status, 201);
  const newId = String(created.body.data.id);
  ids.created = newId;

  assert.equal((await request(`/users/${newId}/role`, { method: "PATCH", body: { role: "technician" } })).status, 200);
  assert.equal((await request(`/users/${newId}/status`, { method: "PATCH", body: { is_active: false } })).status, 200);

  // Repetir el mismo valor no genera un registro nuevo.
  assert.equal((await request(`/users/${newId}/role`, { method: "PATCH", body: { role: "technician" } })).status, 200);

  const logs = await logsFor("user", newId);

  assert.deepEqual(logs.map((log) => log.action), ["user.status_change", "user.role_change", "user.create"]);

  const [statusLog, roleLog, createLog] = logs;

  assert.deepEqual(createLog.details, { name: `${marker} new`, email: `${marker}.new@devdesk.local`, role: "user" });
  assert.deepEqual(roleLog.details, { from: "user", to: "technician" });
  assert.deepEqual(statusLog.details, { from: true, to: false });

  assert.equal(createLog.actor_id, ids.admin);
  assert.equal(createLog.actor_name, `${marker} admin`);
  assert.equal(createLog.user_agent, "audit-test-agent");
  assert.ok(createLog.ip_address);
  assert.equal(createLog.target_label, `${marker} new`);

  // La contraseña nunca llega al registro.
  assert.ok(!JSON.stringify(logs).includes("a-long-enough-password"));
});

test("Incident administration actions are recorded; technician status changes are not", async () => {
  const [incidentId] = incidentIds;

  assert.equal((await request(`/incidents/${incidentId}/priority`, { method: "PATCH", body: { priority: "critical" } })).status, 200);
  assert.equal((await request(`/incidents/${incidentId}/assign`, { method: "PATCH", body: { technicianId: Number(ids.tech) } })).status, 200);
  assert.equal((await request(`/incidents/${incidentId}/assign`, { method: "PATCH", body: { technicianId: Number(ids.tech2) } })).status, 200);
  assert.equal((await request(`/incidents/${incidentId}/status`, { method: "PATCH", body: { status: "in_progress" } })).status, 200);

  // El técnico asignado cambia el estado: queda en el historial, no en la auditoría.
  assert.equal((await request(`/incidents/${incidentId}/status`, { token: tokens.tech2, method: "PATCH", body: { status: "resolved" } })).status, 200);

  const logs = await logsFor("incident", incidentId);

  assert.deepEqual(logs.map((log) => log.action), [
    "incident.status_change",
    "incident.assign",
    "incident.assign",
    "incident.priority_change"
  ]);

  assert.deepEqual(logs[0].details, { from: "open", to: "in_progress" });
  assert.deepEqual(logs[1].details, { from: ids.tech, fromName: `${marker} tech`, to: ids.tech2, toName: `${marker} tech2` });
  assert.deepEqual(logs[2].details, { from: null, fromName: null, to: ids.tech, toName: `${marker} tech` });
  assert.deepEqual(logs[3].details, { from: "low", to: "critical" });
  assert.equal(logs[0].target_label, `${marker} incident`);
});

test("A failed action leaves no audit entry", async () => {
  const before = await logsFor("user", ids.admin);

  // Un admin no puede quitarse su propio rol: 403 y sin registro.
  assert.equal((await request(`/users/${ids.admin}/role`, { method: "PATCH", body: { role: "user" } })).status, 403);
  // Asignar a un usuario que no es técnico: 400 y sin registro.
  assert.equal((await request(`/incidents/${incidentIds[0]}/assign`, { method: "PATCH", body: { technicianId: Number(ids.user) } })).status, 400);

  assert.equal((await logsFor("user", ids.admin)).length, before.length);
  assert.equal((await logsFor("incident", incidentIds[0])).length, 4);
});

test("Audit entries cannot be changed or deleted", async () => {
  const [entry] = await logsFor("incident", incidentIds[0]);

  // Con el rol dueño lo frena el trigger ("append-only"); con el rol de la
  // app (devdesk_app) lo frena antes la falta de permisos.
  const blocked = /append-only|permission denied/;

  await assert.rejects(
    pool.query("UPDATE audit_logs SET action = 'user.create' WHERE id = $1", [entry.id]),
    blocked
  );
  await assert.rejects(pool.query("DELETE FROM audit_logs WHERE id = $1", [entry.id]), blocked);
  await assert.rejects(pool.query("TRUNCATE audit_logs"), blocked);
});

test("The audit log is admin only and validates its filters", async () => {
  assert.equal((await request("/audit-logs", { token: tokens.user })).status, 403);
  assert.equal((await request("/audit-logs", { token: tokens.tech })).status, 403);
  assert.equal((await fetch(`${baseUrl}/audit-logs`)).status, 401);

  for (const query of ["action=user.delete", "targetType=team", "targetId=5", "actorId=abc", "from=yesterday", "limit=500",
    "from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z"]) {
    assert.equal((await request(`/audit-logs?${query}`)).status, 400, query);
  }

  const byActor = await request(`/audit-logs?actorId=${ids.admin}&action=incident.assign&limit=100`);
  assert.equal(byActor.status, 200);
  assert.equal(byActor.body.data.length, 2);
  assert.equal(byActor.body.pagination.totalItems, 2);
});
