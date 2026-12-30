import test from "node:test";
import assert from "node:assert";
import { enhanceDiagnosis } from "../src/devintelligence/enhancedDiagnosis.ts";

test("enhanceDiagnosis enriquece o erro com dados amigáveis e indicativo de correção", () => {
  const diagnosis = enhanceDiagnosis({
    kind: "typescript",
    severity: "error",
    code: "TS2322",
    message: "Type 'string' is not assignable to type 'number'.",
    file: "src/app.ts",
    line: 10
  });

  assert.strictEqual(diagnosis.friendlyTitle, "Tipo incompatível");
  assert.strictEqual(diagnosis.autoFixable, true);
  assert.ok(diagnosis.explanation.includes("src/app.ts"));
});
