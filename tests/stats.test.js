import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

// Las cuentas de usuario y técnico son nuevas, así que sus estadísticas
// solo incluyen los datos de este test. El admin ve toda la base: para él
// se comparan diferencias antes y después de crear los datos.
const marker = `sts${crypto.randomUUID().slice(0, 8)}`;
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

// Crea un incidente "hace N horas" y, opcionalmente, lo resuelve "hace M horas".
async function createIncident({ owner, assignee = null, status = "open", priority = "medium", createdHoursAgo, resolvedHoursAgo }) {
  const result = await pool.query(
    `INSERT INTO incidents (title, description, priority, status, created_by, assigned_to, created_at, updated_at)
     VALUES ($1, 'stats test', $2, $3, $4, $5, NOW() - make_interval(hours => $6), NOW())
     RETURNING id;`,
    [`${marker} incident`, priority, status, ids[owner], assignee ? ids[assignee] : null, createdHoursAgo]
  );

  const id = String(result.rows[0].id);
  incidentIds.push(id);

  if (resolvedHoursAgo !== undefined) {
    await pool.query(
      `INSERT INTO incident_history (incident_id, changed_by, old_status, new_status, changed_at)
       VALUES ($1, $2, 'open', 'resolved', NOW() - make_interval(hours => $3));`,
      [id, ids.tech, resolvedHoursAgo]
    );
  }

  return id;
}

async function stats(token, query = "") {
  const response = await fetch(`${baseUrl}/incidents/stats${query}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  return { status: response.status, body: await response.json() };
}

let adminBefore;

before(async () => {
  await createUser("admin", "admin");
  await createUser("user", "user");
  await createUser("other", "user");
  await createUser("tech", "technician");

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
  adminBefore = (await stats(tokens.admin)).body.data;

  // Usuario: 4 incidentes, 2 asignados al técnico.
  await createIncident({ owner: "user", priority: "critical", createdHoursAgo: 2 });
  await createIncident({ owner: "user", assignee: "tech", status: "in_progress", priority: "high", createdHoursAgo: 30 });
  // Resuelto 10 horas después de creado, dentro del período.
  await createIncident({ owner: "user", assignee: "tech", status: "resolved", priority: "low", createdHoursAgo: 20, resolvedHoursAgo: 10 });
  // Creado y resuelto hace mucho: fuera del período de 7 días.
  await createIncident({ owner: "user", status: "closed", createdHoursAgo: 24 * 40, resolvedHoursAgo: 24 * 39 });
  // Otro usuario: 1 incidente asignado al técnico, resuelto 4 horas después.
  await createIncident({ owner: "other", assignee: "tech", status: "resolved", priority: "critical", createdHoursAgo: 6, resolvedHoursAgo: 2 });
});

after(async () => {
  try {
    await pool.query("DELETE FROM incidents WHERE id = ANY($1::BIGINT[])", [incidentIds]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::BIGINT[])", [Object.values(ids)]);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("A regular user only gets statistics for the incidents they created", async () => {
  const { status, body } = await stats(tokens.user);

  assert.equal(status, 200);
  assert.deepEqual(body.data.totals, { total: 4, open: 1, in_progress: 1, resolved: 1, closed: 1 });
  assert.deepEqual(body.data.active, {
    total: 2,
    unassigned: 1,
    byPriority: { critical: 1, high: 1, medium: 0, low: 0 }
  });

  // Solo cuenta la resolución dentro del período (10 horas).
  assert.deepEqual(body.data.resolution, { count: 1, averageHours: 10, medianHours: 10 });
});

test("A technician only gets statistics for the incidents assigned to them", async () => {
  const { body } = await stats(tokens.tech);

  assert.deepEqual(body.data.totals, { total: 3, open: 0, in_progress: 1, resolved: 2, closed: 0 });
  assert.equal(body.data.active.unassigned, 0);
  assert.deepEqual(body.data.resolution, { count: 2, averageHours: 7, medianHours: 7 });
});

test("Daily activity covers the whole period, including days with no activity", async () => {
  const week = (await stats(tokens.user, "?days=7")).body.data;

  assert.equal(week.activity.length, 7);
  assert.ok(week.activity.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day.date)));
  assert.equal(week.activity.reduce((sum, day) => sum + day.created, 0), 3);
  assert.equal(week.activity.reduce((sum, day) => sum + day.resolved, 0), 1);

  // Con 90 días entra también el incidente de hace 40 días.
  const quarter = (await stats(tokens.user, "?days=90")).body.data;
  assert.equal(quarter.activity.length, 90);
  assert.equal(quarter.activity.reduce((sum, day) => sum + day.created, 0), 4);
  assert.equal(quarter.resolution.count, 2);
  assert.equal(quarter.period.days, 90);
});

test("Days are counted in the requested time zone", async () => {
  const tokyo = (await stats(tokens.user, "?tz=Asia/Tokyo")).body.data;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date());

  assert.equal(tokyo.period.timeZone, "Asia/Tokyo");
  assert.equal(tokyo.activity.at(-1).date, today);
});

test("Administrators see every incident", async () => {
  const { body } = await stats(tokens.admin);

  assert.equal(body.data.totals.total - adminBefore.totals.total, 5);
  assert.equal(body.data.active.total - adminBefore.active.total, 2);
  assert.equal(body.data.active.byPriority.critical - adminBefore.active.byPriority.critical, 1);
});

test("Invalid parameters are rejected and authentication is required", async () => {
  for (const query of ["?days=5", "?days=abc", "?tz=Mars/Olympus", "?tz=UTC';DROP TABLE incidents;--", `?tz=${"A".repeat(70)}`]) {
    assert.equal((await stats(tokens.user, query)).status, 400, query);
  }

  const anonymous = await fetch(`${baseUrl}/incidents/stats`);
  assert.equal(anonymous.status, 401);
});
