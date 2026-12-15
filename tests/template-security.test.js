import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const template = readFileSync(new URL("../template.yaml", import.meta.url), "utf8");
const boundary = JSON.parse(
  readFileSync(new URL("../lambda-permissions-boundary-policy.json", import.meta.url), "utf8")
);
const executionPolicy = JSON.parse(
  readFileSync(new URL("../cloudformation-execution-policy.json", import.meta.url), "utf8")
);

const BOUNDARY_NAME = "DevDeskLambdaPermissionsBoundary";

test("The Lambda role has the permissions boundary", () => {
  assert.match(
    template,
    new RegExp(`PermissionsBoundary: !Sub arn:\\$\\{AWS::Partition\\}:iam::\\$\\{AWS::AccountId\\}:policy/${BOUNDARY_NAME}`)
  );
});

test("The boundary never allows the migrations (owner) database URL", () => {
  const resources = boundary.Statement.flatMap((statement) => [].concat(statement.Resource));
  const parameters = resources.filter((resource) => resource.startsWith("arn:aws:ssm:"));
  const logGroups = resources.filter((resource) => resource.startsWith("arn:aws:logs:"));

  // Parámetros exactos, sin comodines: un "*" podría abarcar la URL del dueño.
  assert.ok(parameters.length > 0);
  assert.ok(parameters.every((resource) => !resource.includes("*")));
  assert.ok(resources.every((resource) => !resource.includes("migrations-database-url")));

  // Logs: solo el grupo de esta Lambda (":*" cubre sus streams).
  assert.ok(logGroups.every((resource) => /log-group:\/aws\/lambda\/devdesk-api(:\*)?$/.test(resource)));
  assert.equal(parameters.length + logGroups.length, resources.length, "Only logs and SSM in the boundary");
});

test("CloudFormation can only change the Lambda role's permissions within the boundary", () => {
  const sensitive = [
    "iam:CreateRole",
    "iam:PutRolePolicy",
    "iam:DeleteRolePolicy",
    "iam:AttachRolePolicy",
    "iam:DetachRolePolicy",
    "iam:PutRolePermissionsBoundary"
  ];

  for (const statement of executionPolicy.Statement) {
    const actions = [].concat(statement.Action);

    for (const action of actions.filter((item) => sensitive.includes(item))) {
      assert.equal(
        statement.Condition?.StringEquals?.["iam:PermissionsBoundary"],
        `arn:aws:iam::970085859917:policy/${BOUNDARY_NAME}`,
        `${action} must require the boundary`
      );
    }

    assert.ok(!actions.includes("iam:DeleteRolePermissionsBoundary"));
  }
});
