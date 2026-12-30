import test from "node:test";
import assert from "node:assert";
import { explainError } from "../src/devintelligence/friendlyExplanation.ts";

test("explica erro TS2304 amigavelmente", () => {
  const explanation = explainError({
    kind: "typescript",
    severity: "error",
    code: "TS2304",
    message: "Cannot find name 'foo'.",
    file: "src/main.ts",
    line: 12
  });

  assert.strictEqual(explanation.title, "Variável ou função não encontrada");
  assert.ok(explanation.explanation.includes("src/main.ts"));
  assert.ok(explanation.suggestion.length > 0);
});

test("explica erro de módulo ausente", () => {
  const explanation = explainError({
    kind: "node",
    severity: "error",
    message: "Cannot find module 'express'"
  });

  assert.strictEqual(explanation.title, "Módulo ou Dependência Ausente");
  assert.ok(explanation.suggestion.includes("npm install"));
});
