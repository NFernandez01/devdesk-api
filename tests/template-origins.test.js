import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// template.yaml declara los orígenes del frontend en dos lugares:
// el CORS de API Gateway (AllowOrigins) y la variable FRONTEND_ORIGINS
// que usa el chequeo de Origin en /auth. SAM no resuelve funciones en
// AllowOrigins, así que la lista es literal en ambos: este test evita
// que queden distintas o que se cuele un origen inseguro.
const template = readFileSync(
  new URL("../template.yaml", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function corsAllowOrigins() {
  const block = template.match(/AllowOrigins:\n((?:\s*#.*\n|\s+- .+\n)+)/);

  assert.ok(block, "AllowOrigins must be a literal YAML list");

  return block[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim().replace(/^['"]|['"]$/g, ""));
}

function frontendOriginsVariable() {
  const match = template.match(/FRONTEND_ORIGINS:\s*['"]?([^'"\n]+)['"]?/);

  assert.ok(match, "FRONTEND_ORIGINS must be set in template.yaml");

  return match[1].split(",").map((origin) => origin.trim());
}

test("API Gateway CORS and FRONTEND_ORIGINS list the same origins", () => {
  assert.deepEqual(
    [...corsAllowOrigins()].sort(),
    [...frontendOriginsVariable()].sort()
  );
});

test("Production origins are HTTPS only", () => {
  for (const origin of [...corsAllowOrigins(), ...frontendOriginsVariable()]) {
    assert.match(origin, /^https:\/\/[^/\s]+$/, `Insecure origin: ${origin}`);
    assert.doesNotMatch(origin, /localhost|127\.0\.0\.1/);
  }
});

test("AllowOrigins does not use intrinsic functions", () => {
  assert.doesNotMatch(template, /AllowOrigins:\s*!/);
  assert.doesNotMatch(template, /AllowOrigins:\s*\{/);
});
