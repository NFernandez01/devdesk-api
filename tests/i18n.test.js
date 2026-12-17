import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import app from "../src/app.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";
import { allowedOrigins } from "../src/config/allowed-origins.js";
import { jwtSecret } from "../src/config/secrets.js";
import { authRateLimitRepository } from "../src/repositories/auth-rate-limit.repository.js";
import { userRepository } from "../src/repositories/user.repository.js";

async function startServer(t) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return `http://127.0.0.1:${server.address().port}`;
}

function mockRateLimits(t) {
  t.mock.method(authRateLimitRepository, "hit", async () => ({ hits: 1, retry_after_seconds: 900 }));
  t.mock.method(authRateLimitRepository, "find", async () => null);
  t.mock.method(authRateLimitRepository, "clear", async () => {});
  t.mock.method(authRateLimitRepository, "deleteExpired", async () => {});
}

async function send(url, { method = "POST", body, token } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      Origin: allowedOrigins[0],
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

test("errors carry a stable code (and params) for the client to translate", async (t) => {
  mockRateLimits(t);
  t.mock.method(userRepository, "findByEmail", async () => null);
  const base = await startServer(t);

  const badLogin = await send(`${base}/auth/login`, { body: { email: "nobody@example.com", password: "WrongPassword2026!" } });
  assert.equal(badLogin.status, 401);
  assert.equal(badLogin.body.code, "INVALID_CREDENTIALS");
  assert.equal(badLogin.body.message, "Invalid email or password");

  const longName = await send(`${base}/auth/register`, {
    body: { name: "x".repeat(101), email: "new@example.com", password: "ValidPassword2026!" }
  });
  assert.equal(longName.status, 400);
  assert.equal(longName.body.code, "FIELD_TOO_LONG");
  assert.deepEqual(longName.body.params, { field: "name", max: 100 });

  const shortPassword = await send(`${base}/auth/register`, {
    body: { name: "New", email: "new@example.com", password: "short" }
  });
  assert.equal(shortPassword.body.code, "PASSWORD_TOO_SHORT");
  assert.deepEqual(shortPassword.body.params, { min: 12 });

  const badLocale = await send(`${base}/auth/register`, {
    body: { name: "New", email: "new@example.com", password: "ValidPassword2026!", locale: "fr" }
  });
  assert.equal(badLocale.status, 400);
  assert.equal(badLocale.body.code, "INVALID_LOCALE");

  const noToken = await send(`${base}/incidents`, { method: "GET" });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.code, "AUTH_REQUIRED");
});

test("the interface language is saved per user through /auth/preferences", async (t) => {
  mockRateLimits(t);
  const user = { id: "321", name: "Ana", email: "ana@example.com", role: "user", is_active: true, locale: null };
  t.mock.method(userRepository, "findById", async (id) => (id === user.id ? user : null));
  const updateLocale = t.mock.method(userRepository, "updateLocale", async (id, locale) => {
    assert.equal(id, user.id);
    user.locale = locale;
    return user;
  });
  const updateProfile = t.mock.method(userRepository, "updateProfile", async () => user);
  const base = await startServer(t);
  const token = jwt.sign({ sub: user.id, role: user.role }, jwtSecret, {
    algorithm: JWT_OPTIONS.algorithm,
    issuer: JWT_OPTIONS.issuer,
    audience: JWT_OPTIONS.audience,
    expiresIn: "5m"
  });
  const url = `${base}/auth/preferences`;

  assert.equal((await send(url, { method: "PATCH", body: { locale: "es" } })).status, 401);

  const invalid = await send(url, { method: "PATCH", body: { locale: "fr" }, token });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, "INVALID_LOCALE");

  const missing = await send(url, { method: "PATCH", body: {}, token });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, "INVALID_LOCALE");

  const saved = await send(url, { method: "PATCH", body: { locale: "es" }, token });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.data, {
    id: "321", name: "Ana", email: "ana@example.com", role: "user", locale: "es", is_active: true
  });
  assert.equal(updateLocale.mock.callCount(), 1);
  // No pasa por el perfil (ni por su límite de intentos).
  assert.equal(updateProfile.mock.callCount(), 0);
});
