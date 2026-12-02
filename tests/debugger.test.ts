import test from "node:test";
import assert from "node:assert/strict";

import { Debugger } from "../src/devintelligence/Debugger.ts";

const dbg = new Debugger();

test("TypeScript erros", () => {
  const out = "src/App.tsx(12,5): error TS2322: Type 'string' is not assignable to type 'number'.\nFound 1 error.";
  const errors = dbg.errors(out);
  assert.ok(errors.length >= 1);
  const e = errors.find(x => x.code === "TS2322")!;
  assert.equal(e.kind, "typescript");
  assert.equal(e.file, "src/App.tsx");
  assert.equal(e.line, 12);
  assert.equal(e.column, 5);
  assert.match(e.message, /not assignable/);

  const vite = "src/a.ts:3:7 - error TS6133: 'Foo' is declared but its value is never read.";
  assert.ok(dbg.errors(vite).some(x => x.code === "TS6133" && x.file === "src/a.ts" && x.line === 3));
});

test("TS6133 reconhecido", () => {
  const errors = dbg.errors("src/x.ts(1,1): error TS6133: 'React' is declared but its value is never read.");
  assert.equal(errors[0].code, "TS6133");
});

test("Kotlin erros", () => {
  const out = "e: file:///app/src/main/kotlin/A.kt:10:5 Unresolved reference: foo";
  const errors = dbg.errors(out);
  assert.ok(errors.some(e => e.kind === "kotlin" && e.file === "/app/src/main/kotlin/A.kt" && e.line === 10 && e.column === 5));
});

test("Gradle erros", () => {
  const out = [
    "> Task :app:compileDebugKotlin FAILED",
    "Execution failed for task ':app:compileDebugKotlin'.",
    "> Compilation error. See log for more details",
    "FAILURE: Build failed with an exception.",
    "BUILD FAILED in 3s"
  ].join("\n");
  const errors = dbg.errors(out);
  assert.ok(errors.some(e => e.kind === "gradle"));
  assert.ok(errors.some(e => e.message.includes(":app:compileDebugKotlin")));
});

test("npm erros", () => {
  const out = "npm ERR! code ERESOLVE\nnpm ERR! ERESOLVE unable to resolve dependency tree\nnpm error ELIFECYCLE Command failed with exit code 1.";
  const errors = dbg.errors(out);
  assert.ok(errors.some(e => e.kind === "npm"));
  assert.ok(errors.some(e => e.code === "ERESOLVE"));
});

test("Node runtime", () => {
  const out = "TypeError: Cannot read properties of undefined (reading 'x')\n    at foo (/app/src/a.js:10:5)";
  const errors = dbg.errors(out);
  assert.ok(errors.some(e => e.message.startsWith("TypeError")));
  assert.ok(errors.some(e => e.file === "/app/src/a.js" && e.line === 10 && e.column === 5));
  assert.ok(dbg.errors("Cannot find module 'express'").some(e => e.kind === "module"));
  assert.ok(dbg.errors("SyntaxError: Unexpected token").some(e => e.kind === "syntax"));
});

test("falha de teste", () => {
  const out = "not ok 1 - deveria somar\n# fail 1\nAssertionError: 1 == 2";
  assert.ok(dbg.errors(out).some(e => e.kind === "test"));
});

test("saída limpa não produz erro", () => {
  assert.deepEqual(dbg.errors("BUILD SUCCESSFUL in 1s\nok 1\n"), []);
  assert.equal(dbg.indicatesFailure("BUILD SUCCESSFUL", 0), false);
  assert.equal(dbg.indicatesFailure("qualquer coisa", 1), true);
  assert.equal(dbg.indicatesFailure("", null), false);
});

test("summarize", () => {
  assert.equal(dbg.summarize([]), "Nenhum erro detectado.");
  const summary = dbg.summarize(dbg.errors("src/a.ts(1,1): error TS1005: ';' expected."));
  assert.ok(summary.includes("src/a.ts:1:1"));
  assert.ok(summary.includes("TS1005"));
});

test("não inventa arquivo/linha", () => {
  const errors = dbg.errors("error TS2322: algo errado");
  assert.equal(errors[0].file, undefined);
  assert.equal(errors[0].line, undefined);
});
