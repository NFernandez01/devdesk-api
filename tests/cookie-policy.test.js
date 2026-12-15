import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { clearRateLimits } from "./helpers/rate-limit.js";

const allowedOrigin =
  process.env.FRONTEND_ORIGIN || "http://localhost:5173";

const testEmail = `cookie.policy.${crypto.randomUUID()}@devdesk.local`;
const testPassword = "DevDeskCookieTest2026!";

let server;
let baseUrl;
let userId;

async function withProductionCookies(callback) {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";

  try {
    return await callback();
  } finally {
    process.env.NODE_ENV = previous;
  }
}

function refreshCookies(response) {
  return response.headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith("devdesk_refresh="));
}

before(async () => {
  await clearRateLimits();

  const passwordHash = await bcrypt.hash(testPassword, 4);
  const result = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ('Cookie Policy Test User', $1, $2, 'user')
      RETURNING id;
    `,
    [testEmail, passwordHash]
  );

  userId = result.rows[0].id;

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    await pool.query("DELETE FROM refresh_sessions WHERE user_id = $1", [userId]);
    await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    await clearRateLimits();
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    await pool.end();
  }
});

test("In production the refresh cookie is partitioned and replaces the legacy one", async () => {
  const response = await withProductionCookies(() =>
    fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: {
        Origin: allowedOrigin,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ email: testEmail, password: testPassword })
    })
  );

  assert.equal(response.status, 200);

  const [legacyClear, partitioned] = refreshCookies(response);

  // Primero se borra la cookie vieja, sin partición.
  assert.match(legacyClear, /^devdesk_refresh=;/);
  assert.match(legacyClear, /Expires=Thu, 01 Jan 1970/);
  assert.doesNotMatch(legacyClear, /Partitioned/);

  // Después se escribe la nueva, particionada.
  assert.match(partitioned, /^devdesk_refresh=[^;]+;/);
  assert.doesNotMatch(partitioned, /^devdesk_refresh=;/);

  for (const attribute of [
    /HttpOnly/,
    /Secure/,
    /SameSite=None/,
    /Partitioned/,
    /Path=\/auth/
  ]) {
    assert.match(partitioned, attribute);
  }

  assert.doesNotMatch(partitioned, /Domain=/i);
});

test("In production logout clears both the partitioned and the legacy cookie", async () => {
  const response = await withProductionCookies(() =>
    fetch(`${baseUrl}/auth/logout`, {
      method: "POST",
      headers: { Origin: allowedOrigin }
    })
  );

  assert.equal(response.status, 200);

  const cookies = refreshCookies(response);

  assert.equal(cookies.length, 2);
  assert.ok(cookies.every((cookie) => /Expires=Thu, 01 Jan 1970/.test(cookie)));
  assert.equal(cookies.filter((cookie) => /Partitioned/.test(cookie)).length, 1);
});

test("Outside production the cookie is not partitioned nor duplicated", async () => {
  const response = await fetch(`${baseUrl}/auth/logout`, {
    method: "POST",
    headers: { Origin: allowedOrigin }
  });

  const cookies = refreshCookies(response);

  assert.equal(cookies.length, 1);
  assert.doesNotMatch(cookies[0], /Partitioned|Secure/);
  assert.match(cookies[0], /SameSite=Lax/);
});

test("CORS only answers allowed origins", async () => {
  const allowed = await fetch(`${baseUrl}/auth/refresh`, {
    method: "OPTIONS",
    headers: {
      Origin: allowedOrigin,
      "Access-Control-Request-Method": "POST"
    }
  });

  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), allowedOrigin);
  assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");

  const foreign = await fetch(`${baseUrl}/auth/refresh`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://evil.example",
      "Access-Control-Request-Method": "POST"
    }
  });

  assert.equal(foreign.headers.get("access-control-allow-origin"), null);
  assert.equal(foreign.headers.get("access-control-allow-credentials"), null);
});
