import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";
import { slaService } from "../src/services/sla.service.js";

const marker = `sla${crypto.randomUUID().slice(0, 8)}`;
const ids = {};
const tokens = {};
const incidents = [];
let originalLowPolicy;
let server;
let baseUrl;

const MINUTE = 60_000;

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

async function createIncident(priority, name = priority) {
  const result = await request("/incidents", {
    token: tokens.user,
    method: "POST",
    body: { title: `${marker} ${name}`, description: "SLA test incident", priority }
  });

  assert.equal(result.status, 201);
  incidents.push(String(result.body.data.id));

  return result.body.data;
}

const assign = (id, key = "tech") =>
  request(`/incidents/${id}/assign`, {
    token: tokens.admin,
    method: "PATCH",
    body: { technicianId: Number(ids[key]) }
  });

const setStatus = (id, status, key = "admin") =>
  request(`/incidents/${id}/status`, { token: tokens[key], method: "PATCH", body: { status } });

const getIncident = async (id, key = "admin") =>
  (await request(`/incidents/${id}`, { token: tokens[key] })).body.data;

/**
 * Mueve la creación y los vencimientos para simular el paso del tiempo:
 * "elapsed" es qué fracción de cada plazo ya pasó.
 */
async function age(id, { firstResponse, resolution }) {
  await pool.query(
    `
      UPDATE incidents
      SET
        created_at = NOW() - INTERVAL '100 minutes',
        first_response_due_at = NOW() - INTERVAL '100 minutes' + make_interval(mins => $2),
        resolution_due_at = NOW() - INTERVAL '100 minutes' + make_interval(mins => $3)
      WHERE id = $1;
    `,
    [id, Math.round(100 / firstResponse), Math.round(100 / resolution)]
  );
}

async function slaNotifications(incidentId) {
  const result = await pool.query(
    `
      SELECT user_id::TEXT, type, data
      FROM notifications
      WHERE incident_id = $1 AND type LIKE 'incident.sla_%'
      ORDER BY id;
    `,
    [incidentId]
  );

  return result.rows;
}

const listIds = async (path, key) => {
  const result = await request(path, { token: tokens[key] });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.data.map((incident) => String(incident.id));
};

before(async () => {
  await createUser("admin", "admin");
  await createUser("user", "user");
  await createUser("tech", "technician");
  await createUser("tech2", "technician");

  const policy = await pool.query(
    "SELECT first_response_minutes, resolution_minutes FROM sla_policies WHERE priority = 'low';"
  );
  originalLowPolicy = policy.rows[0];

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    await pool.query(
      "UPDATE sla_policies SET first_response_minutes = $1, resolution_minutes = $2 WHERE priority = 'low';",
      [originalLowPolicy.first_response_minutes, originalLowPolicy.resolution_minutes]
    );
    await pool.query("DELETE FROM incidents WHERE id = ANY($1::BIGINT[])", [incidents]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::BIGINT[])", [Object.values(ids)]);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("Anyone signed in can read the SLA policies, critical first", async () => {
  const result = await request("/sla/policies", { token: tokens.user });

  assert.equal(result.status, 200);
  assert.deepEqual(
    result.body.data.map((policy) => policy.priority),
    ["critical", "high", "medium", "low"]
  );

  for (const policy of result.body.data) {
    assert.ok(policy.first_response_minutes <= policy.resolution_minutes);
  }
});

test("Only admins can change a policy, with valid times, and it is audited", async () => {
  const body = { firstResponseMinutes: 30, resolutionMinutes: 90 };

  for (const key of ["user", "tech"]) {
    const denied = await request("/sla/policies/low", { token: tokens[key], method: "PATCH", body });
    assert.equal(denied.status, 403);
  }

  const invalid = [
    ["/sla/policies/urgent", body],
    ["/sla/policies/low", { firstResponseMinutes: 0, resolutionMinutes: 90 }],
    ["/sla/policies/low", { firstResponseMinutes: 30, resolutionMinutes: "90" }],
    ["/sla/policies/low", { firstResponseMinutes: 30.5, resolutionMinutes: 90 }],
    ["/sla/policies/low", { firstResponseMinutes: 120, resolutionMinutes: 90 }],
    ["/sla/policies/low", { firstResponseMinutes: 30, resolutionMinutes: 525601 }]
  ];

  for (const [path, payload] of invalid) {
    const result = await request(path, { token: tokens.admin, method: "PATCH", body: payload });
    assert.equal(result.status, 400, `${path} ${JSON.stringify(payload)}`);
  }

  const updated = await request("/sla/policies/low", { token: tokens.admin, method: "PATCH", body });

  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.first_response_minutes, 30);
  assert.equal(updated.body.data.resolution_minutes, 90);

  const audit = await pool.query(
    "SELECT action, target_type, details FROM audit_logs WHERE actor_id = $1 ORDER BY id DESC LIMIT 1;",
    [ids.admin]
  );

  assert.equal(audit.rows[0].action, "sla.policy_update");
  assert.equal(audit.rows[0].target_type, "sla_policy");
  assert.deepEqual(audit.rows[0].details.to, body);

  // Un incidente nuevo usa la política nueva.
  const incident = await createIncident("low", "new policy");
  const created = new Date(incident.created_at).getTime();

  assert.equal(new Date(incident.first_response_due_at).getTime() - created, 30 * MINUTE);
  assert.equal(new Date(incident.resolution_due_at).getTime() - created, 90 * MINUTE);
});

test("A new incident gets due dates from its priority and starts on track", async () => {
  const incident = await createIncident("critical");
  const created = new Date(incident.created_at).getTime();

  assert.equal(new Date(incident.first_response_due_at).getTime() - created, 60 * MINUTE);
  assert.equal(new Date(incident.resolution_due_at).getTime() - created, 240 * MINUTE);
  assert.equal(incident.sla.state, "on_track");
  assert.equal(incident.sla.overdue, false);
  assert.equal(incident.sla.first_response.completed_at, null);
  assert.equal(incident.sla.next_due_at, new Date(incident.first_response_due_at).toISOString());
});

test("Only someone other than the creator gives the first response", async () => {
  const incident = await createIncident("high", "first response");
  await assign(incident.id);

  // Asignar y que el creador comente no es responder.
  await request(`/incidents/${incident.id}/comments`, {
    token: tokens.user,
    method: "POST",
    body: { body: "Any news?" }
  });

  let current = await getIncident(incident.id);
  assert.equal(current.first_responded_at, null);
  assert.equal(current.sla.first_response.state, "on_track");

  await request(`/incidents/${incident.id}/comments`, {
    token: tokens.tech,
    method: "POST",
    body: { body: "Looking into it." }
  });

  current = await getIncident(incident.id);
  assert.notEqual(current.first_responded_at, null);
  assert.equal(current.sla.first_response.state, "met");
  assert.equal(current.sla.next_due_at, new Date(current.resolution_due_at).toISOString());
});

test("Resolving completes the resolution target and reopening restarts it", async () => {
  const incident = await createIncident("medium", "resolution");

  assert.equal((await setStatus(incident.id, "in_progress")).status, 200);

  let current = await getIncident(incident.id);
  assert.notEqual(current.first_responded_at, null, "an admin status change is a response");
  assert.equal(current.resolved_at, null);

  await setStatus(incident.id, "resolved");
  current = await getIncident(incident.id);
  assert.notEqual(current.resolved_at, null);
  assert.equal(current.sla.resolution.state, "met");
  assert.equal(current.sla.state, "met");
  assert.equal(current.sla.next_due_at, null);

  // Cerrar después de resolver conserva cuándo se resolvió.
  const resolvedAt = current.resolved_at;
  await setStatus(incident.id, "closed");
  assert.equal((await getIncident(incident.id)).resolved_at, resolvedAt);

  await setStatus(incident.id, "open");
  current = await getIncident(incident.id);
  assert.equal(current.resolved_at, null);
  assert.equal(current.sla.resolution.state, "on_track");
});

test("Changing the priority recalculates the due dates from creation", async () => {
  const incident = await createIncident("low", "escalated");
  const created = new Date(incident.created_at).getTime();

  const result = await request(`/incidents/${incident.id}/priority`, {
    token: tokens.admin,
    method: "PATCH",
    body: { priority: "critical" }
  });

  assert.equal(result.status, 200);
  assert.equal(new Date(result.body.data.first_response_due_at).getTime() - created, 60 * MINUTE);
  assert.equal(new Date(result.body.data.resolution_due_at).getTime() - created, 240 * MINUTE);
});

test("SLA state reflects time passing: at risk, then breached", async () => {
  const incident = await createIncident("medium", "aging");

  await age(incident.id, { firstResponse: 0.5, resolution: 0.2 });
  assert.equal((await getIncident(incident.id)).sla.state, "on_track");

  await age(incident.id, { firstResponse: 0.8, resolution: 0.2 });
  let current = await getIncident(incident.id);
  assert.equal(current.sla.first_response.state, "at_risk");
  assert.equal(current.sla.state, "at_risk");
  assert.equal(current.sla.overdue, false);

  await age(incident.id, { firstResponse: 1.25, resolution: 0.5 });
  current = await getIncident(incident.id);
  assert.equal(current.sla.first_response.state, "breached");
  assert.equal(current.sla.overdue, true);

  // Responder tarde deja el objetivo incumplido, pero ya no "vencido".
  await setStatus(incident.id, "in_progress");
  current = await getIncident(incident.id);
  assert.equal(current.sla.first_response.state, "breached");
  assert.equal(current.sla.overdue, false);
});

test("Work queues filter active incidents for admins", async () => {
  const unassigned = await createIncident("medium", "queue unassigned");
  const critical = await createIncident("critical", "queue critical");
  const overdue = await createIncident("high", "queue overdue");
  const done = await createIncident("critical", "queue done");

  await assign(critical.id);
  await assign(overdue.id);
  await age(overdue.id, { firstResponse: 2, resolution: 0.5 });
  await setStatus(done.id, "resolved");

  const queue = (name) =>
    listIds(`/incidents?queue=${name}&search=${marker}%20queue&limit=100`, "admin");

  assert.deepEqual(new Set(await queue("unassigned")), new Set([unassigned.id]));
  assert.deepEqual(new Set(await queue("critical")), new Set([critical.id]));
  assert.deepEqual(new Set(await queue("overdue")), new Set([overdue.id]));
  assert.deepEqual(
    new Set(await queue("pending")),
    new Set([unassigned.id, critical.id, overdue.id])
  );

  // Ordenar por vencimiento: primero el vencido; el resuelto, al final.
  const byDue = await listIds(
    `/incidents?search=${marker}%20queue&sortBy=sla_due&order=asc&limit=100`,
    "admin"
  );
  assert.equal(byDue[0], overdue.id);
  assert.equal(byDue.at(-1), done.id);

  const invalid = await request("/incidents?queue=everything", { token: tokens.admin });
  assert.equal(invalid.status, 400);
});

test("Technicians work their own queues; users have none", async () => {
  const mine = await createIncident("high", "tech mine");
  const other = await createIncident("critical", "tech other");

  await assign(mine.id, "tech2");
  await assign(other.id, "tech");
  await age(mine.id, { firstResponse: 3, resolution: 1.5 });

  const queue = (name) =>
    listIds(`/incidents/assigned?queue=${name}&search=${marker}%20tech&limit=100`, "tech2");

  assert.deepEqual(await queue("mine"), [mine.id]);
  assert.deepEqual(await queue("overdue"), [mine.id]);
  assert.deepEqual(await queue("critical"), []);

  const counts = await request("/incidents/queues", { token: tokens.tech2 });

  assert.equal(counts.status, 200);
  assert.deepEqual(counts.body.data, {
    mine: 1,
    unassigned: 0,
    critical: 0,
    pending: 1,
    overdue: 1,
    atRisk: 0
  });

  const adminCounts = await request("/incidents/queues", { token: tokens.admin });
  assert.equal(adminCounts.status, 200);
  assert.ok(adminCounts.body.data.overdue >= 2);

  assert.equal((await request("/incidents/queues", { token: tokens.user })).status, 403);
});

test("Alerts: due soon to the technician, overdue to technician and admins, once each", async () => {
  const assigned = await createIncident("medium", "alert assigned");
  const orphan = await createIncident("medium", "alert orphan");
  await assign(assigned.id);

  // Nada que avisar todavía.
  await slaService.sweepAlerts();
  assert.deepEqual(await slaNotifications(assigned.id), []);

  // Primera respuesta por vencer.
  await age(assigned.id, { firstResponse: 0.8, resolution: 0.2 });
  await age(orphan.id, { firstResponse: 0.8, resolution: 0.2 });
  await slaService.sweepAlerts();

  let alerts = await slaNotifications(assigned.id);
  assert.deepEqual(alerts.map((a) => [a.user_id, a.type, a.data.target]), [
    [ids.tech, "incident.sla_warning", "first_response"]
  ]);

  // Sin técnico, el aviso va a los administradores.
  const orphanAlerts = await slaNotifications(orphan.id);
  assert.ok(orphanAlerts.some((a) => a.user_id === ids.admin && a.type === "incident.sla_warning"));
  assert.ok(!orphanAlerts.some((a) => a.user_id === ids.user));

  // Otro barrido sin cambios no repite avisos.
  await slaService.sweepAlerts();
  assert.equal((await slaNotifications(assigned.id)).length, 1);

  // Vence: al técnico y a los administradores.
  await age(assigned.id, { firstResponse: 1.5, resolution: 0.4 });
  await slaService.sweepAlerts();

  alerts = await slaNotifications(assigned.id);
  const breached = alerts.filter((a) => a.type === "incident.sla_breached");
  assert.deepEqual(new Set(breached.map((a) => a.user_id)).has(ids.tech), true);
  assert.deepEqual(new Set(breached.map((a) => a.user_id)).has(ids.admin), true);
  assert.ok(breached.every((a) => a.data.target === "first_response"));
  assert.ok(!alerts.some((a) => a.user_id === ids.user), "the creator gets no SLA alerts");

  await slaService.sweepAlerts();
  assert.equal((await slaNotifications(assigned.id)).length, alerts.length);

  // Las alertas aparecen en la bandeja del técnico.
  const inbox = await request("/notifications?unread=true", { token: tokens.tech });
  assert.ok(inbox.body.data.some((n) => n.type === "incident.sla_breached" && n.incident_id === assigned.id));
  assert.ok(inbox.body.data.every((n) => n.type.startsWith("incident.sla_") ? n.actor_name === "DevDesk SLA" : true));
});

test("Resolved incidents are not alerted", async () => {
  const incident = await createIncident("medium", "alert resolved");
  await setStatus(incident.id, "resolved");
  await age(incident.id, { firstResponse: 3, resolution: 2 });

  await slaService.sweepAlerts();
  assert.deepEqual(await slaNotifications(incident.id), []);
});

test("Stats include SLA compliance for the period", async () => {
  const result = await request("/incidents/stats?days=7", { token: tokens.tech });

  assert.equal(result.status, 200);

  const { sla } = result.body.data;
  assert.equal(typeof sla.firstResponse.total, "number");
  assert.ok(sla.firstResponse.inTime <= sla.firstResponse.total);
  assert.ok(sla.firstResponse.compliance === null || (sla.firstResponse.compliance >= 0 && sla.firstResponse.compliance <= 100));
  assert.ok(sla.resolution.inTime <= sla.resolution.total);
  assert.ok(sla.active.overdue >= 0);
  assert.ok(sla.active.atRisk >= 0);
});
