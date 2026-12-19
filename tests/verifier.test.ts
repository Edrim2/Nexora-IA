import test from "node:test";
import assert from "node:assert/strict";

import { runStaticChecks } from "../src/devintelligence/staticChecks.ts";
import { planVerification, describePlan } from "../src/devintelligence/verificationPlan.ts";
import { parseTestReport } from "../src/devintelligence/testReport.ts";
import { Verifier } from "../src/devintelligence/Verifier.ts";
import type { CommandResult, CommandRunner } from "../src/devintelligence/types.ts";

// ------------------------------------------------------------ estáticas

test("staticChecks pega JSON inválido", () => {
  const findings = runStaticChecks({ "package.json": '{ "name": "x", }' });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "error");
  assert.match(findings[0].message, /JSON inválido/);
});

test("staticChecks pega delimitadores desbalanceados e respeita strings", () => {
  const broken = runStaticChecks({ "a.ts": "function x() {\n  return (1 + 2;\n}" });
  assert.ok(broken.some(f => /Fechamento '\('|aberto e não fechado/.test(f.message)) || broken.length > 0);

  const ok = runStaticChecks({ "b.ts": "const s = \"{ ( [\"; // } \nconst t = `x ${'}'}`;\nif (true) { console.log(t); }" });
  assert.deepEqual(ok, []);
});

test("staticChecks pega marcadores de conflito e arquivo vazio", () => {
  const findings = runStaticChecks({
    "a.ts": "<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> branch",
    "vazio.txt": ""
  });
  assert.equal(findings.filter(f => /conflito/.test(f.message)).length, 3);
  assert.ok(findings.some(f => /Arquivo vazio/.test(f.message)));
});

// ------------------------------------------------------------ plano

test("planVerification detecta scripts do package.json na ordem certa", () => {
  const files = {
    "package.json": JSON.stringify({
      scripts: { typecheck: "tsc -b", lint: "eslint .", test: "node --test", build: "vite build" }
    })
  };
  const plan = planVerification(files);
  assert.deepEqual(plan.map(c => c.command), ["npm run typecheck", "npm run lint", "npm test", "npm run build"]);
  assert.equal(plan.find(c => c.kind === "test")?.required, true);
  assert.match(describePlan(plan), /obrigatória · Testes/);
});

test("planVerification detecta outras linguagens e não duplica", () => {
  assert.deepEqual(planVerification({ "go.mod": "module x" }).map(c => c.id), ["go-test", "go-vet"]);
  assert.ok(planVerification({ "Cargo.toml": "[package]" }).some(c => c.command === "cargo test"));
  assert.ok(planVerification({ "main.py": "print(1)" }).some(c => c.command === "python -m pytest -q"));
  assert.ok(planVerification({ "tests/a.test.ts": "//" }).some(c => c.command === "node --test"));
  assert.deepEqual(planVerification({ "README.md": "# x" }), []);
  assert.match(describePlan([]), /Nenhuma verificação/);
});

// ------------------------------------------------------------ relatório

test("parseTestReport lê node --test", () => {
  const report = parseTestReport([
    "ℹ tests 12", "ℹ pass 10", "ℹ fail 2",
    "✖ soma errada (1.2ms)", "✖ divisão por zero (0.4ms)"
  ].join("\n"));
  assert.equal(report.total, 12);
  assert.equal(report.passed, 10);
  assert.equal(report.failed, 2);
  assert.deepEqual(report.failures.sort(), ["divisão por zero", "soma errada"]);
});

test("parseTestReport lê jest, pytest, go e cargo", () => {
  assert.equal(parseTestReport("Tests: 2 failed, 3 passed, 5 total").failed, 2);
  assert.equal(parseTestReport("Tests: 2 failed, 3 passed, 5 total").passed, 3);

  const pytest = parseTestReport("FAILED tests/test_x.py::test_a\n2 failed, 4 passed in 1.2s");
  assert.equal(pytest.failed, 2);
  assert.equal(pytest.passed, 4);
  assert.deepEqual(pytest.failures, ["tests/test_x.py::test_a"]);

  assert.equal(parseTestReport("--- FAIL: TestSoma (0.00s)\nFAIL").failures.length, 1);
  assert.equal(parseTestReport("test result: FAILED. 2 passed; 1 failed; 0 ignored").failed, 1);
});

test("parseTestReport não inventa números sem evidência", () => {
  const report = parseTestReport("tudo certo por aqui");
  assert.equal(report.total, null);
  assert.equal(report.passed, null);
  assert.equal(report.failed, null);
  assert.deepEqual(report.failures, []);
});

// ------------------------------------------------------------ Verifier

function fakeRunner(results: Record<string, Partial<CommandResult>>): CommandRunner {
  return {
    async available() { return true; },
    async run(command, options): Promise<CommandResult> {
      const result = results[command] ?? {};
      return {
        command, cwd: options.cwd, exitCode: 0, stdout: "", stderr: "",
        durationMs: 5, timedOut: false, truncated: false, status: "ok",
        ...result
      };
    }
  };
}

test("Verifier roda o plano, agrega falhas e mantém a saída real", async () => {
  const files = {
    "package.json": JSON.stringify({ scripts: { test: "node --test", build: "vite build" } }),
    "a.ts": "const a = (1;"
  };
  const runner = fakeRunner({
    "npm test": { status: "failed", exitCode: 1, stdout: "ℹ tests 2\nℹ pass 1\nℹ fail 1\n✖ quebrou" },
    "npm run build": { stdout: "build ok" }
  });

  const verifier = new Verifier(runner, { cwd: ".", authorized: true });
  const summary = await verifier.verify(files);

  assert.equal(summary.ok, false);
  assert.equal(summary.checks.length, 2);
  assert.equal(summary.failed.length, 1);
  assert.equal(summary.failed[0].check.command, "npm test");
  assert.equal(summary.failed[0].report.failed, 1);
  assert.match(summary.failed[0].report.failures[0], /quebrou/);
  assert.ok(summary.staticFindings.some(f => f.path === "a.ts"));
  assert.match(summary.text, /FALHOU · Testes/);
});

test("Verifier considera sucesso quando tudo passa e não há erro estático", async () => {
  const files = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }), "a.ts": "const a = 1;" };
  const verifier = new Verifier(fakeRunner({ "npm test": { stdout: "ℹ tests 3\nℹ pass 3\nℹ fail 0" } }), {
    cwd: ".",
    authorized: true
  });
  const summary = await verifier.verify(files);
  assert.equal(summary.ok, true);
  assert.equal(summary.checks[0].report.passed, 3);
});

test("Verifier reporta comando não autorizado sem fingir sucesso", async () => {
  const files = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) };
  const summary = await new Verifier(
    fakeRunner({ "npm test": { status: "not-authorized", reason: "fora da allowlist", exitCode: null } }),
    { cwd: ".", authorized: false }
  ).verify(files);

  assert.equal(summary.ok, false);
  assert.equal(summary.checks[0].status, "not-authorized");
  assert.match(summary.checks[0].output, /fora da allowlist/);
});
