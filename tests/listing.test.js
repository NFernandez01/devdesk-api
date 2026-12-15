import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";

// Marcador único: cada búsqueda del test solo encuentra sus propios datos,
// aunque la base tenga otros registros.
const marker = `lst${crypto.randomUUID().slice(0, 8)}`;

const ids = {};
const tokens = {};
const incidents = {};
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
    [`${marker} ${key}`, `${marker}.${key}@devdesk.local`, role, isActive]
  );

  ids[key] = String(result.rows[0].id);
  tokens[key] = sign(ids[key], role);
}

async function get(path, token = tokens.admin) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  return { status: response.status, body: await response.json() };
}

async function createIncident(key, { priority, createdAt, assignedTo, owner = "creator" }) {
  const result = await pool.query(
    `
      INSERT INTO incidents (title, description, priority, created_by, assigned_to, created_at, updated_at)
      VALUES ($1, 'listing test', $2, $3, $4, $5, $5)
      RETURNING id;
    `,
    [`${marker} ${key}`, priority, ids[owner], assignedTo ?? null, createdAt]
  );

  incidents[key] = String(result.rows[0].id);
}

const titles = (body) => body.data.map((item) => item.title.replace(`${marker} `, ""));

before(async () => {
  await createUser("admin", "admin");
  await createUser("creator", "user");
  await createUser("other", "user");
  await createUser("tech1", "technician");
  await createUser("tech2", "technician");
  await createUser("inactive", "user", false);

  await createIncident("a", { priority: "low", createdAt: "2026-01-10T12:00:00Z", assignedTo: ids.tech1 });
  await createIncident("b", { priority: "critical", createdAt: "2026-02-10T12:00:00Z", assignedTo: ids.tech1 });
  await createIncident("c", { priority: "medium", createdAt: "2026-03-10T12:00:00Z" });
  await createIncident("d", { priority: "high", createdAt: "2026-04-10T12:00:00Z", assignedTo: ids.tech2 });
  await createIncident("e", { priority: "high", createdAt: "2026-05-10T12:00:00Z", owner: "other" });

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    await pool.query("DELETE FROM incidents WHERE id = ANY($1::BIGINT[])", [Object.values(incidents)]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::BIGINT[])", [Object.values(ids)]);
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("Users are paginated and filtered on the server, with a global summary", async () => {
  const all = await get(`/users?search=${marker}&limit=100`);

  assert.equal(all.status, 200);
  assert.equal(all.body.pagination.totalItems, 6);
  assert.ok(all.body.data.every((user) => !Object.hasOwn(user, "password_hash")));

  const page2 = await get(`/users?search=${marker}&limit=4&page=2`);
  assert.equal(page2.body.data.length, 2);
  assert.equal(page2.body.pagination.totalPages, 2);
  assert.equal(page2.body.pagination.hasPreviousPage, true);
  assert.equal(page2.body.pagination.hasNextPage, false);

  const technicians = await get(`/users?search=${marker}&role=technician`);
  assert.equal(technicians.body.pagination.totalItems, 2);

  const inactive = await get(`/users?search=${marker}&status=inactive`);
  assert.equal(inactive.body.pagination.totalItems, 1);

  // El resumen cuenta todas las cuentas, no solo las filtradas.
  const { summary } = technicians.body;
  assert.ok(summary.total >= 6);
  assert.equal(summary.active + summary.inactive, summary.total);
  assert.ok(summary.technicians >= 2 && summary.admins >= 1);

  // Búsqueda por email.
  const byEmail = await get(`/users?search=${marker}.tech1@`);
  assert.equal(byEmail.body.pagination.totalItems, 1);

  for (const query of ["role=superadmin", "status=deleted", "limit=101", "page=0", `search=${"a".repeat(101)}`]) {
    assert.equal((await get(`/users?${query}`)).status, 400, query);
  }
});

test("Incidents can be filtered by technician, unassigned and date range", async () => {
  const base = `/incidents?search=${marker}&limit=100`;

  assert.deepEqual(titles((await get(`${base}&assignedTo=${ids.tech1}`)).body).sort(), ["a", "b"]);
  assert.deepEqual(titles((await get(`${base}&unassigned=true`)).body).sort(), ["c", "e"]);

  // Desde inclusive, hasta exclusive.
  const range = await get(`${base}&createdFrom=2026-02-10T12:00:00Z&createdTo=2026-04-10T12:00:00Z`);
  assert.deepEqual(titles(range.body).sort(), ["b", "c"]);

  const combined = await get(`${base}&priority=high&unassigned=true`);
  assert.deepEqual(titles(combined.body), ["e"]);
});

test("Incidents can be sorted by priority, creation and update date", async () => {
  const base = `/incidents?search=${marker}&limit=100`;

  assert.deepEqual(titles((await get(base)).body), ["e", "d", "c", "b", "a"]);
  assert.deepEqual(titles((await get(`${base}&sortBy=created_at&order=asc`)).body), ["a", "b", "c", "d", "e"]);

  // Prioridad: critical > high > medium > low; a igual prioridad, el más nuevo primero.
  assert.deepEqual(titles((await get(`${base}&sortBy=priority`)).body), ["b", "e", "d", "c", "a"]);
  assert.deepEqual(titles((await get(`${base}&sortBy=priority&order=asc`)).body), ["a", "c", "e", "d", "b"]);

  await pool.query("UPDATE incidents SET updated_at = '2026-12-01T00:00:00Z' WHERE id = $1", [incidents.a]);
  assert.equal(titles((await get(`${base}&sortBy=updated_at`)).body)[0], "a");
});

test("Invalid filters are rejected with 400", async () => {
  const invalid = [
    `assignedTo=${ids.tech1}&unassigned=true`,
    "assignedTo=abc",
    "unassigned=yes",
    "createdFrom=2026-13-45",
    "createdFrom=yesterday",
    "createdFrom=2026-05-01T00:00:00Z&createdTo=2026-04-01T00:00:00Z",
    "sortBy=title",
    "sortBy=created_at;DROP TABLE incidents",
    "order=sideways"
  ];

  for (const query of invalid) {
    assert.equal((await get(`/incidents?${query}`)).status, 400, query);
  }
});

test("Filters never widen what a user or technician can see", async () => {
  // Un usuario común filtrando por técnico solo ve sus propios incidentes.
  const creator = await get(`/incidents?search=${marker}&assignedTo=${ids.tech2}`, tokens.creator);
  assert.deepEqual(titles(creator.body), ["d"]);

  const other = await get(`/incidents?search=${marker}&limit=100`, tokens.other);
  assert.deepEqual(titles(other.body), ["e"]);

  // El técnico solo ve los suyos, aunque pida los de otro técnico.
  const tech1 = await get(`/incidents/assigned?search=${marker}&assignedTo=${ids.tech2}&sortBy=priority`, tokens.tech1);
  assert.equal(tech1.status, 200);
  assert.deepEqual(titles(tech1.body), ["b", "a"]);
  assert.equal(tech1.body.total, 2);
  assert.equal(tech1.body.pagination.totalItems, 2);

  const tech1Page = await get(`/incidents/assigned?search=${marker}&limit=1&page=2`, tokens.tech1);
  assert.deepEqual(titles(tech1Page.body), ["a"]);
  assert.equal(tech1Page.body.pagination.hasPreviousPage, true);

  const tech1Critical = await get(`/incidents/assigned?search=${marker}&priority=critical`, tokens.tech1);
  assert.deepEqual(titles(tech1Critical.body), ["b"]);
});

test("List and detail responses include creator and technician names", async () => {
  const list = await get(`/incidents?search=${marker}&assignedTo=${ids.tech1}&sortBy=created_at&order=asc`);
  assert.equal(list.body.data[0].created_by_name, `${marker} creator`);
  assert.equal(list.body.data[0].assigned_to_name, `${marker} tech1`);

  const unassigned = await get(`/incidents/${incidents.c}`);
  assert.equal(unassigned.status, 200);
  assert.equal(unassigned.body.data.created_by_name, `${marker} creator`);
  assert.equal(unassigned.body.data.assigned_to_name, null);

  const assigned = await get(`/incidents/assigned?search=${marker}`, tokens.tech1);
  assert.ok(assigned.body.data.every((item) => item.assigned_to_name === `${marker} tech1`));

  // Los nombres no agregan campos sensibles de los usuarios.
  assert.equal(Object.hasOwn(unassigned.body.data, "email"), false);
  assert.equal(Object.hasOwn(unassigned.body.data, "password_hash"), false);
});
