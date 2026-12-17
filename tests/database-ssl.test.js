import { test } from "node:test";
import assert from "node:assert/strict";

import { withVerifiedSsl } from "../src/config/database.js";

test("Weak SSL modes are upgraded to verify-full", () => {
  for (const mode of ["prefer", "require", "verify-ca"]) {
    const url = new URL(withVerifiedSsl(`postgres://u:p%40ss@db.example.com/app?sslmode=${mode}&channel_binding=require`));
    assert.equal(url.searchParams.get("sslmode"), "verify-full");
    assert.equal(url.searchParams.get("channel_binding"), "require");
    assert.equal(url.password, "p%40ss");
  }
});

test("Other SSL settings are left as they are", () => {
  for (const url of ["postgres://u:p@db/app?sslmode=verify-full", "postgres://u:p@db/app?sslmode=disable", "postgres://u:p@db/app"]) {
    assert.equal(new URL(withVerifiedSsl(url)).searchParams.get("sslmode"), new URL(url).searchParams.get("sslmode"));
  }
});
