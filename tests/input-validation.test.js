import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";
import { errorMiddleware } from "../src/middlewares/error.middleware.js";
import { escapeLikePattern, parseId } from "../src/utils/validation.js";
import { clearRateLimits } from "./helpers/rate-limit.js";

const allowedOrigin =
  process.env.FRONTEND_ORIGIN || "http://localhost:5173";

const suffix = crypto.randomUUID();
const loginEmail = `validation.login.${suffix}@devdesk.local`;
const loginPassword = "DevDeskValidation2026!";

let server;
let baseUrl;
let adminId;
let adminToken;
const createdEmails = [];

async function request(path, { method = "POST", body, raw, token = adminToken, contentType = "application/json" } = {}) {
  const headers = { Origin: allowedOrigin };

  if (token) headers.Authorization = `Bearer ${token}`;
  if (contentType) headers["Content-Type"] = contentType;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body))
  });

  return { status: response.status, body: await response.json() };
}

function createIncident(body) {
  return request("/incidents", { body });
}

function uniqueEmail(label) {
  const email = `validation.${label}.${suffix}@devdesk.local`;
  createdEmails.push(email);
  return email;
}

before(async () => {
  await clearRateLimits();

  const passwordHash = await bcrypt.hash(loginPassword, 4);
  const result = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ('Validation Admin', $1, $2, 'admin')
      RETURNING id;
    `,
    [loginEmail, passwordHash]
  );

  adminId = result.rows[0].id;
  createdEmails.push(loginEmail);

  adminToken = jwt.sign(
    { sub: String(adminId), role: "admin" },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...JWT_OPTIONS }
  );

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    await pool.query("DELETE FROM incidents WHERE created_by = $1", [adminId]);
    await pool.query(
      `DELETE FROM refresh_sessions
       WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1::TEXT[]))`,
      [createdEmails]
    );
    await pool.query("DELETE FROM users WHERE email = ANY($1::TEXT[])", [createdEmails]);
    await clearRateLimits();
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("Incident fields with a wrong type or length are rejected with 400", async () => {
  const cases = [
    { title: 123, description: "d" },
    { title: ["a"], description: "d" },
    { title: "   ", description: "d" },
    { title: "a".repeat(151), description: "d" },
    { title: "t", description: { text: "d" } },
    { title: "t", description: "a".repeat(5001) },
    { title: "bad\u0000title", description: "d" },
    { title: "bad\ntitle", description: "d" },
    { title: "t", description: "d", priority: "urgent" }
  ];

  for (const body of cases) {
    const response = await createIncident(body);

    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 80));
    assert.equal(response.body.success, false);
  }
});

test("Valid incidents are stored trimmed and keep line breaks", async () => {
  const response = await createIncident({
    title: "   Printer offline   ",
    description: "  Line one\nLine two\twith tab  ",
    priority: "high"
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.data.title, "Printer offline");
  assert.equal(response.body.data.description, "Line one\nLine two\twith tab");
  assert.equal(response.body.data.priority, "high");

  const longest = await createIncident({
    title: "a".repeat(150),
    description: "b".repeat(5000)
  });

  assert.equal(longest.status, 201);
  assert.equal(longest.body.data.priority, "medium");
});

test("Search treats % and _ literally and has a maximum length", async () => {
  const marker = crypto.randomUUID().slice(0, 8);

  await createIncident({ title: `${marker} 100% broken`, description: "d" });
  await createIncident({ title: `${marker} 100 broken`, description: "d" });
  await createIncident({ title: `${marker} a_b`, description: "d" });
  await createIncident({ title: `${marker} axb`, description: "d" });

  const percent = await request(
    `/incidents?search=${encodeURIComponent(`${marker} 100%`)}`,
    { method: "GET" }
  );

  assert.equal(percent.status, 200);
  assert.deepEqual(percent.body.data.map((i) => i.title), [`${marker} 100% broken`]);

  const underscore = await request(
    `/incidents?search=${encodeURIComponent(`${marker} a_b`)}`,
    { method: "GET" }
  );

  assert.deepEqual(underscore.body.data.map((i) => i.title), [`${marker} a_b`]);

  const tooLong = await request(`/incidents?search=${"a".repeat(101)}`, { method: "GET" });
  assert.equal(tooLong.status, 400);
});

test("IDs outside the BIGINT range are rejected with 400", async () => {
  const giant = "99999999999999999999";

  assert.equal((await request(`/incidents/${giant}`, { method: "GET" })).status, 400);
  assert.equal((await request(`/incidents/${giant}/history`, { method: "GET" })).status, 400);
  assert.equal(
    (await request("/incidents/1/assign", { method: "PATCH", body: { technicianId: giant } })).status,
    400
  );
  assert.equal(
    (await request(`/users/${giant}/role`, { method: "PATCH", body: { role: "user" } })).status,
    400
  );

  // El mayor BIGINT es un ID válido: simplemente no existe.
  assert.equal(
    (await request("/incidents/9223372036854775807", { method: "GET" })).status,
    404
  );
});

test("Missing, malformed, non-object or oversized bodies are rejected cleanly", async () => {
  const noBody = await request("/incidents/1/status", { method: "PATCH", contentType: null });
  assert.equal(noBody.status, 400);

  const broken = await request("/incidents", { raw: "{broken" });
  assert.equal(broken.status, 400);
  assert.equal(broken.body.message, "Malformed JSON body");

  const array = await request("/incidents", { raw: "[1, 2]" });
  assert.equal(array.status, 400);
  assert.equal(array.body.message, "Request body must be a JSON object");

  const oversized = await createIncident({ title: "t", description: "a".repeat(40_000) });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.body.message, "Request body is too large");
});

test("Registration applies the same rules as user creation", async () => {
  await clearRateLimits();

  const register = (body) => request("/auth/register", { body, token: null });

  const invalid = [
    { name: "a".repeat(101), email: uniqueEmail("long-name"), password: "x".repeat(12) },
    { name: "Name", email: `${"a".repeat(150)}@x.local`, password: "x".repeat(12) },
    { name: 5, email: uniqueEmail("numeric-name"), password: "x".repeat(12) },
    // 37 caracteres "ñ" ocupan 74 bytes: superan el límite de bcrypt.
    { name: "Name", email: uniqueEmail("long-password"), password: "ñ".repeat(37) }
  ];

  for (const body of invalid) {
    assert.equal((await register(body)).status, 400, JSON.stringify(body).slice(0, 80));
  }

  assert.equal((await request("/auth/register", { token: null, contentType: null })).status, 400);

  // Los intentos inválidos también cuentan para el límite de registros.
  await clearRateLimits();

  const email = uniqueEmail("trimmed");
  const valid = await register({
    name: "   Trimmed Name   ",
    email: `  ${email.toUpperCase()}  `,
    password: "p".repeat(72)
  });

  assert.equal(valid.status, 201);
  assert.equal(valid.body.data.user.name, "Trimmed Name");
  assert.equal(valid.body.data.user.email, email);

  await clearRateLimits();
});

test("Admin user creation rejects passwords longer than 72 bytes", async () => {
  const response = await request("/users", {
    body: { name: "Long", email: uniqueEmail("admin-long"), password: "p".repeat(73) }
  });

  assert.equal(response.status, 400);
  assert.match(response.body.message, /72 bytes/);
});

test("Login rejects non-string credentials with 400 but not long passwords", async () => {
  await clearRateLimits();

  const login = (body) => request("/auth/login", { body, token: null });

  assert.equal((await login({ email: loginEmail, password: 123456789012 })).status, 400);
  assert.equal((await login({ email: { a: 1 }, password: "x".repeat(12) })).status, 400);

  // Un usuario existente con una contraseña larga no debe quedar afuera:
  // el login no aplica el máximo de las contraseñas nuevas.
  assert.equal((await login({ email: loginEmail, password: "x".repeat(200) })).status, 401);
  assert.equal((await login({ email: loginEmail, password: loginPassword })).status, 200);

  await clearRateLimits();
});

test("Database errors caused by invalid input become 400, others stay 500", () => {
  const run = (error) => {
    let result;
    const res = {
      status(code) {
        result = { code };
        return this;
      },
      json(body) {
        result.body = body;
        return this;
      }
    };
    const originalWarn = console.warn;
    const originalError = console.error;
    console.warn = () => {};
    console.error = () => {};

    try {
      errorMiddleware(error, {}, res, () => {});
    } finally {
      console.warn = originalWarn;
      console.error = originalError;
    }

    return result;
  };

  const tooLong = run(Object.assign(new Error("value too long"), { code: "22001" }));
  assert.deepEqual(tooLong, { code: 400, body: { success: false, message: "Invalid input", code: "INVALID_INPUT" } });

  const unexpected = run(new Error("connection lost"));
  assert.equal(unexpected.code, 500);
  assert.equal(unexpected.body.message, "Internal server error");

  // Un error de cliente que no es AppError no expone su mensaje interno.
  const libraryError = run(Object.assign(new Error("internal detail"), { statusCode: 415 }));
  assert.equal(libraryError.code, 415);
  assert.doesNotMatch(libraryError.body.message, /internal detail/);
});

test("Validation helpers", () => {
  assert.equal(parseId("42"), "42");
  assert.equal(parseId(42), "42");
  assert.equal(parseId("9223372036854775807"), "9223372036854775807");

  for (const value of ["0", "-1", "01", "1.5", "9223372036854775808", "", null, undefined, ["1"], "1e3"]) {
    assert.throws(() => parseId(value), /Invalid/);
  }

  assert.equal(escapeLikePattern("100%_a\\b"), "100\\%\\_a\\\\b");
});
