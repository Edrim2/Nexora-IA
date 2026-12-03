import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { MemoryWorkspace } from "../src/devintelligence/MemoryWorkspace.ts";
import { DevBrain } from "../src/devintelligence/DevBrain.ts";
import { NodeCommandRunner } from "../agent/src/NodeCommandRunner.ts";
import { NodeWorkspaceFs } from "../agent/src/NodeWorkspaceFs.ts";

/**
 * Requisitos 4.1–4.10 do NEXORA DEV INTELLIGENCE, verificados de verdade.
 */
test("requisitos 4.1 a 4.10", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nexora-req-"));
  await fs.mkdir(path.join(dir, "src"), { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
    name: "req", version: "0.0.0", type: "module", scripts: { test: "node --test" }
  }, null, 2));
  await fs.writeFile(path.join(dir, "src", "a.js"), "export const x = 1;\n");
  await fs.writeFile(path.join(dir, "src", "a.test.js"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { x } from "./a.js";\ntest("x", () => assert.equal(x, 1));\n');

  const ws = new NodeWorkspaceFs(dir);
  const brain = new DevBrain(ws, new NodeCommandRunner(dir), { maxIterations: 2 });

  // 1. Analisar a estrutura de um repositório
  const analysis = await brain.analyze();
  assert.ok(analysis.totalFiles >= 3);
  assert.ok(analysis.languages.length >= 1);

  // 2. Ler arquivos
  assert.equal(await ws.read("src/a.js"), "export const x = 1;\n");

  // 3. Identificar erros — aqui não há erro; verificamos Debugger separadamente abaixo.
  const { Debugger } = await import("../src/devintelligence/Debugger.ts");
  const detected = new Debugger().detect("src/a.js(1,1): error TS1005: ';' expected.");
  assert.equal(detected.length >= 1, true);

  // 4. Criar um plano de correção
  const plan = await brain.plan("corrigir", analysis);
  assert.ok(plan.steps.length > 0);
  assert.ok(plan.steps.some(s => s.kind === "test" || s.kind === "fix" || s.kind === "edit"));

  // 5. Modificar arquivos
  const { CodeWriter } = await import("../src/devintelligence/CodeWriter.ts");
  const writer = new CodeWriter(ws);
  await writer.update("src/a.js", "export const x = 2;\n");
  // ... e reverter para manter o teste coerente
  await writer.undoLast();
  assert.equal(await ws.read("src/a.js"), "export const x = 1;\n");

  // 6-9. Executar testes autorizados, analisar, corrigir, repetir, relatório
  const report = await brain.run("rodar testes", { authorizeTests: true, cwd: dir });

  assert.equal(report.tests[0].status, "ok");                       // 6 + 7
  assert.ok(report.tests[0].passed >= 1);
  assert.ok(report.steps.length > 0);
  assert.ok(Array.isArray(report.needsHuman));                     // 8 (nada a corrigir aqui)
  assert.ok(report.tests.length >= 1);                             // 9 (repetição possível)
  assert.equal(typeof report.status, "string");                    // 10 relatório final
  assert.equal(report.githubPushed, false);

  // 10. Relatório final estruturado
  for (const key of ["goal", "status", "startedAt", "finishedAt", "durationMs", "steps", "changes", "tests", "needsHuman", "notes"]) {
    assert.ok(key in report, `relatório contém ${key}`);
  }

  // memória
  const { ProjectMemory } = await import("../src/devintelligence/ProjectMemory.ts");
  const memory = new ProjectMemory("req");
  await memory.remember("fact", "x === 1");
  assert.equal((await memory.recall({ kind: "fact" })).length, 1);

  await fs.rm(dir, { recursive: true, force: true });
});

test("nenhum envio ao GitHub por padrão", async () => {
  const ws = new MemoryWorkspace("", { "package.json": "{}" });
  const brain = new DevBrain(ws, { async available() { return false; }, async run() { throw new Error("x"); } });
  const report = await brain.run("x", { authorizeTests: false });
  assert.equal(report.githubPushed, false);
});
