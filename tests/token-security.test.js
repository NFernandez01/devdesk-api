import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import crypto from "node:crypto";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { JWT_OPTIONS } from "../src/config/jwt.js";
import { refreshSessionRepository } from "../src/repositories/refresh-session.repository.js";
import { clearRateLimits } from "./helpers/rate-limit.js";

const allowedOrigin =
  process.env.FRONTEND_ORIGIN || "http://localhost:5173";

const testEmail = `token.security.${crypto.randomUUID()}@devdesk.local`;
const testPassword = "DevDeskTokenTest2026!";

const DAY_MS = 24 * 60 * 60 * 1000;

let server;
let baseUrl;
let userId;

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function extractRefreshToken(response) {
  const match = response.headers
    .get("set-cookie")
    ?.match(/devdesk_refresh=([^;]+)/);

  assert.ok(match, "Expected devdesk_refresh cookie");

  return decodeURIComponent(match[1]);
}

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Origin: allowedOrigin,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
}

async function login() {
  const response = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: testEmail, password: testPassword })
  });

  assert.equal(response.status, 200);

  return extractRefreshToken(response);
}

async function refresh(refreshToken) {
  return request("/auth/refresh", {
    method: "POST",
    headers: {
      Cookie: `devdesk_refresh=${encodeURIComponent(refreshToken)}`
    }
  });
}

async function findSession(refreshToken) {
  return refreshSessionRepository.findByTokenHash(hashToken(refreshToken));
}

function signToken(options) {
  return jwt.sign(
    { sub: String(userId), role: "user" },
    process.env.JWT_SECRET,
    { expiresIn: "5m", ...options }
  );
}

async function getIncidents(token) {
  return request("/incidents", {
    headers: { Authorization: `Bearer ${token}` }
  });
}

before(async () => {
  await clearRateLimits();

  const passwordHash = await bcrypt.hash(testPassword, 4);

  const result = await pool.query(
    `
      INSERT INTO users (name, email, password_hash, role)
      VALUES ('Token Security Test User', $1, $2, 'user')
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

test("Access tokens must use HS256 and the expected issuer and audience", async () => {
  const valid = await getIncidents(signToken(JWT_OPTIONS));
  assert.equal(valid.status, 200);

  // Firmado con el secreto correcto, pero sin emisor ni destinatario.
  const withoutClaims = await getIncidents(signToken({}));
  assert.equal(withoutClaims.status, 401);

  const wrongAudience = await getIncidents(
    signToken({ ...JWT_OPTIONS, audience: "another-app" })
  );
  assert.equal(wrongAudience.status, 401);

  const wrongIssuer = await getIncidents(
    signToken({ ...JWT_OPTIONS, issuer: "someone-else" })
  );
  assert.equal(wrongIssuer.status, 401);

  // Mismo secreto, otro algoritmo: también se rechaza.
  const wrongAlgorithm = await getIncidents(
    signToken({ ...JWT_OPTIONS, algorithm: "HS512" })
  );
  assert.equal(wrongAlgorithm.status, 401);
});

test("Login starts a session with a 30-day absolute lifetime", async () => {
  const session = await findSession(await login());

  const absoluteMs = new Date(session.absolute_expires_at) - Date.now();
  const idleMs = new Date(session.expires_at) - Date.now();

  assert.ok(Math.abs(absoluteMs - 30 * DAY_MS) < 60_000);
  assert.ok(Math.abs(idleMs - 7 * DAY_MS) < 60_000);
});

test("Refresh never extends a session past its absolute lifetime", async () => {
  const refreshToken = await login();
  const session = await findSession(refreshToken);

  // A la familia le quedan 2 días: el refresh no puede dar 7.
  await pool.query(
    `
      UPDATE refresh_sessions
      SET absolute_expires_at = NOW() + INTERVAL '2 days'
      WHERE family_id = $1;
    `,
    [session.family_id]
  );

  const response = await refresh(refreshToken);
  assert.equal(response.status, 200);

  const rotated = await findSession(extractRefreshToken(response));
  const remainingMs = new Date(rotated.expires_at) - Date.now();

  assert.equal(rotated.family_id, session.family_id);
  assert.equal(
    new Date(rotated.expires_at).getTime(),
    new Date(rotated.absolute_expires_at).getTime()
  );
  assert.ok(Math.abs(remainingMs - 2 * DAY_MS) < 60_000);
});

test("Refresh is rejected once the absolute lifetime has passed", async () => {
  const refreshToken = await login();
  const session = await findSession(refreshToken);

  // La sesión sigue "activa" por inactividad (7 días), pero ya pasó
  // su duración máxima absoluta.
  await pool.query(
    `
      UPDATE refresh_sessions
      SET absolute_expires_at = NOW() - INTERVAL '1 minute'
      WHERE family_id = $1;
    `,
    [session.family_id]
  );

  const response = await refresh(refreshToken);
  assert.equal(response.status, 401);

  const revoked = await findSession(refreshToken);
  assert.ok(revoked.revoked_at, "Expired session must be revoked");
});

test("Cleanup deletes sessions expired for more than a day", async () => {
  const insertSession = async (expiresInterval) => {
    const tokenHash = hashToken(crypto.randomUUID());

    await pool.query(
      `
        INSERT INTO refresh_sessions (
          user_id, family_id, token_hash,
          created_at, expires_at, absolute_expires_at, revoked_at
        )
        VALUES (
          $1, $2, $3,
          NOW() - INTERVAL '40 days',
          NOW() + $4::INTERVAL,
          NOW() + $4::INTERVAL,
          NOW() - INTERVAL '1 hour'
        );
      `,
      [userId, crypto.randomUUID(), tokenHash, expiresInterval]
    );

    return tokenHash;
  };

  const longExpired = await insertSession("-2 days");
  const recentlyExpired = await insertSession("-1 hour");
  const revokedButValid = await insertSession("3 days");

  const deleted = await refreshSessionRepository.deleteExpired();
  assert.ok(deleted >= 1);

  assert.equal(
    await refreshSessionRepository.findByTokenHash(longExpired),
    null
  );
  assert.ok(await refreshSessionRepository.findByTokenHash(recentlyExpired));
  assert.ok(await refreshSessionRepository.findByTokenHash(revokedButValid));
});
