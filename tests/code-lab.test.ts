import test from "node:test";
import assert from "node:assert/strict";

import {
  buildDiagnosisPrompt,
  detectLanguage,
  formatRun,
  parseAiDiagnosis,
  truncateOutput,
  type LabRun
} from "../src/lab/codeLab.ts";

test("detectLanguage reconhece shell e javascript por nome/conteúdo", () => {
  assert.equal(detectLanguage("script.sh"), "shell");
  assert.equal(detectLanguage("app.mjs"), "javascript");
  assert.equal(detectLanguage("#!/bin/bash\necho oi"), "shell");
  assert.equal(detectLanguage("ls -la"), "shell");
  assert.equal(detectLanguage("const a = 1;"), "javascript");
});

test("truncateOutput limita saída gigante e avisa", () => {
  const huge = "x".repeat(100);
  const out = truncateOutput(huge, 10);
  assert.equal(out, "xxxxxxxxxx\n…(saída truncada)");
  assert.equal(truncateOutput("curto", 10), "curto");
});

test("formatRun junta saída, erro e metadados", () => {
  const run: LabRun = {
    language: "javascript",
    ok: false,
    output: "console.log antes do erro",
    error: "ReferenceError: x is not defined",
    durationMs: 12,
    timedOut: false
  };
  const text = formatRun(run);
  assert.match(text, /console\.log antes do erro/);
  assert.match(text, /\[erro\] ReferenceError/);
  assert.match(text, /falhou · 12 ms · javascript/);

  const timeout = formatRun({ ...run, error: "", timedOut: true });
  assert.match(timeout, /tempo esgotado/);
});

test("buildDiagnosisPrompt inclui código, saída e pedido de bloco corrigido", () => {
  const prompt = buildDiagnosisPrompt({
    code: "console.log(a)",
    language: "javascript",
    output: "",
    error: "ReferenceError: a is not defined"
  });
  assert.match(prompt, /console\.log\(a\)/);
  assert.match(prompt, /ReferenceError/);
  assert.match(prompt, /bloco/);
  assert.match(prompt, /\(vazia\)/);
});

test("parseAiDiagnosis separa explicação do código corrigido", () => {
  const parsed = parseAiDiagnosis("O erro é X.\n```js\nconst a = 1;\n```\nPronto.");
  assert.match(parsed.explanation, /O erro é X\./);
  assert.match(parsed.explanation, /Pronto\./);
  assert.equal(parsed.fixedCode, "const a = 1;");

  const noCode = parseAiDiagnosis("Só uma explicação.");
  assert.equal(noCode.fixedCode, null);
  assert.equal(noCode.explanation, "Só uma explicação.");

  const empty = parseAiDiagnosis("   ");
  assert.deepEqual(empty, { explanation: "", fixedCode: null });
});
