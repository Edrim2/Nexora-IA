import test from "node:test";
import assert from "node:assert/strict";

import {
  buildDiagnosisPrompt,
  codeContext,
  detectLanguage,
  findErrorLine,
  formatRun,
  parseAiDiagnosis,
  truncateOutput,
  type LabRun
} from "../src/lab/codeLab.ts";
import {
  buildStepProgram,
  collectDeclaredNames,
  splitTopLevelStatements
} from "../src/lab/stepProgram.ts";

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

test("splitTopLevelStatements separa declarações e mantém blocos inteiros", () => {
  const code = [
    "const a = 1;",
    "let b = 2",
    "if (a) {",
    "  b++;",
    "}",
    "console.log(a, b);"
  ].join("\n");
  const statements = splitTopLevelStatements(code);
  assert.deepEqual(statements.map(s => s.text), [
    "const a = 1;",
    "let b = 2",
    "if (a) {\n  b++;\n}",
    "console.log(a, b);"
  ]);
  assert.equal(statements[2].startLine, 3);
  assert.equal(statements[2].endLine, 5);
});

test("splitTopLevelStatements respeita strings, template e comentários", () => {
  const code = [
    'const texto = "a;b\\nc";',
    "const tpl = `x; ${1 + 2}`;",
    "// comentário; com ponto e vírgula",
    "const ultimo = 3;"
  ].join("\n");
  const statements = splitTopLevelStatements(code);
  assert.equal(statements.length, 3);
  assert.match(statements[0].text, /a;b/);
  assert.match(statements[1].text, /\$\{1 \+ 2\}/);
  assert.equal(statements[2].text, "const ultimo = 3;");
});

test("collectDeclaredNames pega let/const/var, múltiplos e destructuring", () => {
  const statements = splitTopLevelStatements([
    "const a = 1, b = 2;",
    "let { x, y: apelido } = obj;",
    "var [primeiro, segundo] = lista;",
    "function soma(p, q) { return p + q; }",
    "class Minha {}"
  ].join("\n"));
  const names = collectDeclaredNames(statements);
  for (const expected of ["a", "b", "x", "apelido", "primeiro", "segundo", "soma", "Minha"]) {
    assert.ok(names.includes(expected), `faltou ${expected}: ${names.join(",")}`);
  }
});

test("buildStepProgram gera gerador com retratos e recusa import/export", () => {
  const program = buildStepProgram("const a = 1;\na = 2;");
  assert.ok(program);
  assert.equal(program.statements.length, 2);
  assert.match(program.source, /function\* __nxmain\(\)/);
  assert.match(program.source, /globalThis\.__nxgen = __nxmain\(\);/);
  assert.match(program.source, /"a": \(\(\) =>/);

  assert.equal(buildStepProgram("import x from 'y';"), null);
  assert.equal(buildStepProgram("   \n// só comentário\n"), null);
});

test("findErrorLine e codeContext localizam o erro", () => {
  const error = "ReferenceError: x is not defined\n    at <anonymous>:3:9";
  assert.equal(findErrorLine(error), 3);
  assert.equal(findErrorLine("erro sem linha"), null);

  const code = ["const a = 1;", "const b = 2;", "console.log(x);", "const c = 4;", "const d = 5;"].join("\n");
  const context = codeContext(code, 3, 1);
  assert.match(context, />\s+3 \| console\.log\(x\);/);
  assert.match(context, / 2 \| const b = 2;/);
  assert.match(context, / 4 \| const c = 4;/);
  assert.doesNotMatch(context, /const a = 1/);
});

test("programa de passos executa e retrata as variáveis a cada passo", () => {
  const program = buildStepProgram("const a = 1;\nlet b = a + 1;\nb = b * 2;");
  assert.ok(program);

  const g = globalThis as { __nxgen?: Generator<Record<string, unknown>> };
  delete g.__nxgen;
  new Function(program.source)();
  const gen = g.__nxgen;
  assert.ok(gen);

  const passo1 = gen.next();
  assert.equal((passo1.value as Record<string, unknown>).a, 1);
  assert.equal((passo1.value as Record<string, unknown>).b, "<indefinido>");

  const passo2 = gen.next();
  assert.deepEqual(passo2.value, { a: 1, b: 2 });

  const passo3 = gen.next();
  assert.deepEqual(passo3.value, { a: 1, b: 4 });

  delete g.__nxgen;
});

test("programa de passos propaga erro para o sandbox capturar", () => {
  const program = buildStepProgram("const a = 1;\nthrow new Error(\"falha aqui\");");
  assert.ok(program);
  const g = globalThis as { __nxgen?: Generator<Record<string, unknown>> };
  delete g.__nxgen;
  new Function(program.source)();
  const gen = g.__nxgen;
  assert.ok(gen);
  gen.next();
  assert.throws(() => gen.next(), /falha aqui/);
  delete g.__nxgen;
});
