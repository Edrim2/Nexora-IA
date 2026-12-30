import test from "node:test";
import assert from "node:assert";
import { buildPullRequestPayload } from "../src/devintelligence/autonomousHelper.ts";

test("buildPullRequestPayload monta payload padronizado para PR", () => {
  const pr = buildPullRequestPayload("user", "my-repo", "nexora/fix-1", "Corrigir bug", "Ajustado o index.ts");
  assert.strictEqual(pr.owner, "user");
  assert.strictEqual(pr.repo, "my-repo");
  assert.strictEqual(pr.branch, "nexora/fix-1");
  assert.strictEqual(pr.baseBranch, "main");
  assert.ok(pr.title.includes("Corrigir bug"));
  assert.ok(pr.body.includes("Ajustado o index.ts"));
});
