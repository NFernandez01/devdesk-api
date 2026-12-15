import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcrypt";
import crypto from "node:crypto";

import app from "../src/app.js";
import { handler } from "../src/lambda.js";
import { pool } from "../src/config/database.js";
import { userRepository } from "../src/repositories/user.repository.js";
import { authRateLimits, RATE_LIMIT_MESSAGE } from "../src/config/rate-limits.js";
import { clearRateLimits } from "./helpers/rate-limit.js";

const allowedOrigin =
  process.env.FRONTEND_ORIGIN || "http://localhost:5173";

const testPassword = "DevDeskTestPassword2026!";

// IPs de documentación (RFC 5737): nunca pertenecen a clientes reales.
const LAMBDA_IP_A = "198.51.100.7";
const LAMBDA_IP_B = "198.51.100.8";

let server;
let baseUrl;
const createdUserIds = [];
const usedEmails = [];

function uniqueEmail(label) {
  const email = `rate.${label}.${crypto.randomUUID()}@example.com`;
  usedEmails.push(email);
  return email;
}

async function post(path, body, headers = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      Origin: allowedOrigin,
      "Content-Type": "application/json",
      ...headers
    },
    body: JSON.stringify(body)
  });
}

function login(email, password) {
  return post("/auth/login", { email, password });
}

async function createUser(label) {
  const email = uniqueEmail(label);
  const passwordHash = await bcrypt.hash(testPassword, 4);

  const user = await userRepository.create({
    name: `Rate Limit ${label}`,
    email,
    passwordHash,
    role: "user"
  });

  createdUserIds.push(user.id);

  return user;
}

// Evento como el que API Gateway (HTTP API) envía a Lambda.
function apiGatewayLoginEvent({ sourceIp, forwardedFor, email }) {
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: "/auth/login",
    rawQueryString: "",
    headers: {
      origin: allowedOrigin,
      "content-type": "application/json",
      "x-forwarded-for": forwardedFor
    },
    requestContext: {
      accountId: "000000000000",
      apiId: "test",
      domainName: "test.execute-api.us-east-2.amazonaws.com",
      requestId: crypto.randomUUID(),
      routeKey: "$default",
      stage: "$default",
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
      http: {
        method: "POST",
        path: "/auth/login",
        protocol: "HTTP/1.1",
        sourceIp,
        userAgent: "devdesk-rate-limit-test"
      }
    },
    body: JSON.stringify({ email, password: "wrong-password-123" }),
    isBase64Encoded: false
  };
}

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => {
  await clearRateLimits([LAMBDA_IP_A, LAMBDA_IP_B]);
});

after(async () => {
  try {
    await clearRateLimits([LAMBDA_IP_A, LAMBDA_IP_B]);

    await pool.query(
      "DELETE FROM auth_rate_limits WHERE key = ANY($1::TEXT[])",
      [usedEmails.map((email) => `login:email:${email}`)]
    );

    await pool.query(
      "DELETE FROM refresh_sessions WHERE user_id = ANY($1::BIGINT[])",
      [createdUserIds]
    );

    await pool.query(
      "DELETE FROM users WHERE id = ANY($1::BIGINT[])",
      [createdUserIds]
    );
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });

    await pool.end();
  }
});

test("register is limited per IP and returns Retry-After", async () => {
  const { limit } = authRateLimits.registerByIp;

  // Pedidos inválidos: cuentan igual para el límite, pero no crean usuarios.
  for (let i = 0; i < limit; i++) {
    const response = await post("/auth/register", { email: "invalid" });
    assert.equal(response.status, 400);
  }

  const blocked = await post("/auth/register", { email: "invalid" });
  const body = await blocked.json();

  assert.equal(blocked.status, 429);
  assert.equal(body.message, RATE_LIMIT_MESSAGE);

  const retryAfter = Number(blocked.headers.get("retry-after"));
  assert.ok(retryAfter > 0 && retryAfter <= authRateLimits.registerByIp.windowSeconds);
});

test("login is limited per IP across different emails", async () => {
  const { limit } = authRateLimits.loginByIp;

  for (let i = 0; i < limit; i++) {
    const response = await login(uniqueEmail("ip"), "wrong-password-123");
    assert.equal(response.status, 401);
  }

  const blocked = await login(uniqueEmail("ip"), "wrong-password-123");

  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
});

test("failed logins lock the email, even with the correct password", async () => {
  const user = await createUser("lock");
  const { limit } = authRateLimits.loginFailuresByEmail;

  for (let i = 0; i < limit; i++) {
    const response = await login(user.email, "wrong-password-123");
    assert.equal(response.status, 401);
  }

  const blocked = await login(user.email, testPassword);
  const body = await blocked.json();

  assert.equal(blocked.status, 429);
  assert.equal(body.message, RATE_LIMIT_MESSAGE);
});

test("a successful login resets the failed attempts of the email", async () => {
  const user = await createUser("reset");
  const { limit } = authRateLimits.loginFailuresByEmail;

  for (let i = 0; i < limit - 1; i++) {
    await login(user.email, "wrong-password-123");
  }

  const success = await login(user.email, testPassword);
  assert.equal(success.status, 200);

  const counter = await pool.query(
    "SELECT hits FROM auth_rate_limits WHERE key = $1",
    [`login:email:${user.email}`]
  );

  assert.equal(counter.rowCount, 0);
});

test("on Lambda the limit uses API Gateway's source IP, not X-Forwarded-For", async () => {
  const { limit } = authRateLimits.loginByIp;

  // Mismo sourceIp, pero un X-Forwarded-For falso distinto en cada pedido.
  for (let i = 0; i < limit; i++) {
    const response = await handler(
      apiGatewayLoginEvent({
        sourceIp: LAMBDA_IP_A,
        forwardedFor: `203.0.113.${i}`,
        email: uniqueEmail("lambda")
      }),
      {}
    );

    assert.equal(response.statusCode, 401);
  }

  const blocked = await handler(
    apiGatewayLoginEvent({
      sourceIp: LAMBDA_IP_A,
      forwardedFor: "203.0.113.250",
      email: uniqueEmail("lambda")
    }),
    {}
  );

  assert.equal(blocked.statusCode, 429);

  // Otra IP real no está afectada por el bloqueo.
  const otherIp = await handler(
    apiGatewayLoginEvent({
      sourceIp: LAMBDA_IP_B,
      forwardedFor: LAMBDA_IP_A,
      email: uniqueEmail("lambda")
    }),
    {}
  );

  assert.equal(otherIp.statusCode, 401);
});
