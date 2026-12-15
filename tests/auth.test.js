import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import app from "../src/app.js";
import { pool } from "../src/config/database.js";
import { clearRateLimits } from "./helpers/rate-limit.js";

const allowedOrigin =
  process.env.FRONTEND_ORIGIN || "http://localhost:5173";

const testEmail = `auth.test.${crypto.randomUUID()}@example.com`;
const testPassword = "DevDeskTestPassword2026!";

let server;
let baseUrl;
let createdUserId;

function extractRefreshToken(response) {
  const setCookie = response.headers.get("set-cookie");

  assert.ok(setCookie, "Expected Set-Cookie header");
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Path=\/auth/i);

  const match = setCookie.match(/devdesk_refresh=([^;]+)/);

  assert.ok(match, "Expected devdesk_refresh cookie");

  return decodeURIComponent(match[1]);
}

function cookieHeader(token) {
  return `devdesk_refresh=${encodeURIComponent(token)}`;
}

async function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Origin: allowedOrigin,
      ...(options.headers || {})
    }
  });
}

before(async () => {
  await clearRateLimits();

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  try {
    if (createdUserId) {
      await pool.query(
        "DELETE FROM refresh_sessions WHERE user_id = $1",
        [createdUserId]
      );

      await pool.query(
        "DELETE FROM users WHERE id = $1",
        [createdUserId]
      );
    }
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }

    await pool.end();
  }
});

test("Authentication API integration", async () => {
  // 1. Reject requests without a trusted origin.
  const missingOriginResponse = await fetch(
    `${baseUrl}/auth/login`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: testEmail,
        password: testPassword
      })
    }
  );

  assert.equal(missingOriginResponse.status, 403);

  // 2. Register a new user.
  const registerResponse = await request("/auth/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: "Authentication Test",
      email: testEmail,
      password: testPassword
    })
  });

  assert.equal(registerResponse.status, 201);

  const registerBody = await registerResponse.json();

  assert.equal(registerBody.success, true);
  assert.equal(registerBody.data.user.email, testEmail);
  assert.equal(registerBody.data.user.role, "user");
  assert.ok(registerBody.data.user.id);
  assert.ok(registerBody.data.token);
  assert.equal(
    Object.hasOwn(registerBody.data, "refreshToken"),
    false
  );

  createdUserId = registerBody.data.user.id;

  const registeredRefreshToken =
    extractRefreshToken(registerResponse);

  // 3. Reject duplicate registration.
  const duplicateResponse = await request("/auth/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: "Authentication Test",
      email: testEmail,
      password: testPassword
    })
  });

  assert.equal(duplicateResponse.status, 409);

  // 4. Reject invalid credentials.
  const invalidLoginResponse = await request("/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      email: testEmail,
      password: "WrongPassword2026!"
    })
  });

  assert.equal(invalidLoginResponse.status, 401);

  // 5. Login with valid credentials.
  const loginResponse = await request("/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      email: testEmail,
      password: testPassword
    })
  });

  assert.equal(loginResponse.status, 200);

  const loginBody = await loginResponse.json();

  assert.equal(loginBody.success, true);
  assert.equal(loginBody.data.user.email, testEmail);
  assert.ok(loginBody.data.token);

  const originalRefreshToken = extractRefreshToken(loginResponse);

  // 6. Simulate concurrent refresh requests using the same token.
  const [refreshResponse, concurrentRefreshResponse] =
    await Promise.all([
      request("/auth/refresh", {
        method: "POST",
        headers: {
          Cookie: cookieHeader(originalRefreshToken)
        }
      }),
      request("/auth/refresh", {
        method: "POST",
        headers: {
          Cookie: cookieHeader(originalRefreshToken)
        }
      })
    ]);

  assert.equal(refreshResponse.status, 200);
  assert.equal(concurrentRefreshResponse.status, 200);

  const refreshBody = await refreshResponse.json();
  const concurrentRefreshBody =
    await concurrentRefreshResponse.json();

  assert.equal(refreshBody.success, true);
  assert.equal(concurrentRefreshBody.success, true);
  assert.equal(refreshBody.data.user.email, testEmail);
  assert.equal(concurrentRefreshBody.data.user.email, testEmail);

  const rotatedRefreshToken =
    extractRefreshToken(refreshResponse);

  const replayedRefreshToken =
    extractRefreshToken(concurrentRefreshResponse);

  assert.notEqual(rotatedRefreshToken, originalRefreshToken);
  assert.equal(replayedRefreshToken, rotatedRefreshToken);

  // 7. Move the original token outside the replay grace period.
  const { createHash } = await import("node:crypto");

  const originalTokenHash = createHash("sha256")
    .update(originalRefreshToken)
    .digest("hex");

  await pool.query(
    `
      UPDATE refresh_sessions
      SET last_used_at = NOW() - INTERVAL '11 seconds'
      WHERE token_hash = $1;
    `,
    [originalTokenHash]
  );

  // 8. Reuse outside the grace period must revoke the token family.
  const reuseResponse = await request("/auth/refresh", {
    method: "POST",
    headers: {
      Cookie: cookieHeader(originalRefreshToken)
    }
  });

  assert.equal(reuseResponse.status, 401);

  const reuseBody = await reuseResponse.json();

  assert.match(reuseBody.message, /reuse detected/i);

  const revokedFamilyResponse = await request("/auth/refresh", {
    method: "POST",
    headers: {
      Cookie: cookieHeader(rotatedRefreshToken)
    }
  });

  assert.equal(revokedFamilyResponse.status, 401);
  // 9. Login again to create a fresh session.
  const secondLoginResponse = await request("/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      email: testEmail,
      password: testPassword
    })
  });

  assert.equal(secondLoginResponse.status, 200);

  const logoutRefreshToken =
    extractRefreshToken(secondLoginResponse);

  // 10. Logout must revoke the refresh session and clear the cookie.
  const logoutResponse = await request("/auth/logout", {
    method: "POST",
    headers: {
      Cookie: cookieHeader(logoutRefreshToken)
    }
  });

  assert.equal(logoutResponse.status, 200);

  const logoutBody = await logoutResponse.json();

  assert.equal(logoutBody.success, true);

  const clearedCookie = logoutResponse.headers.get("set-cookie");

  assert.ok(clearedCookie);
  assert.match(clearedCookie, /devdesk_refresh=/);
  assert.match(clearedCookie, /Expires=/i);

  // 11. A logged-out refresh token must no longer work.
  const afterLogoutResponse = await request("/auth/refresh", {
    method: "POST",
    headers: {
      Cookie: cookieHeader(logoutRefreshToken)
    }
  });

  assert.equal(afterLogoutResponse.status, 401);

  // 12. Refresh without a cookie must be rejected.
  const missingCookieResponse = await request("/auth/refresh", {
    method: "POST"
  });

  assert.equal(missingCookieResponse.status, 401);
});
