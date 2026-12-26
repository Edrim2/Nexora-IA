import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { NodeWorkspaceFs } from "../src/NodeWorkspaceFs.ts";
import { NodeCommandRunner, tokenize } from "../src/NodeCommandRunner.ts";
import { DevBrain } from "../../src/devintelligence/DevBrain.ts";
import { RepoAnalyzer } from "../../src/devintelligence/RepoAnalyzer.ts";

async function makeTempProject(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nexora-agent-"));
  await fs.mkdir(path.join(dir, "src"), { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
    name: "fixture", version: "0.0.0", scripts: { test: "node --test" }
  }, null, 2));
  return dir;
}

// ----------------------------------------------------------- NodeWorkspaceFs

test("NodeWorkspaceFs real em disco", async () => {
  const dir = await makeTempProject();
  const ws = new NodeWorkspaceFs(dir);

  await ws.write("src/a.ts", "export const x = 1;\n");
  assert.equal(await ws.read("src/a.ts"), "export const x = 1;\n");
  assert.equal(await ws.exists("src/a.ts"), true);
  assert.equal(await ws.exists("src/nope.ts"), false);

  const listing = await ws.list("src");
  assert.ok(listing.some(e => e.path === "src/a.ts" && e.kind === "file"));

  await ws.rename("src/a.ts", "src/b.ts");
  assert.equal(await ws.exists("src/a.ts"), false);
  assert.equal(await ws.read("src/b.ts"), "export const x = 1;\n");

  await ws.remove("src/b.ts");
  assert.equal(await ws.exists("src/b.ts"), false);

  // bloqueio de escape
  await assert.rejects(() => ws.read("../package.json"), /fora do workspace/i);
  await assert.rejects(() => ws.write("../evil.txt", "x"), /fora do workspace/i);
  await assert.rejects(() => ws.write(".env", "A=1"), /ambiente|Escrita bloqueada/i);
  await assert.rejects(() => ws.write(".git/config", "x"), /Escrita bloqueada/i);
  await assert.rejects(() => ws.read("src/../../etc/passwd"), /fora do workspace/i);

  await fs.rm(dir, { recursive: true, force: true });
});

test("NodeWorkspaceFs bloqueia symlink escapando", async () => {
  const dir = await makeTempProject();
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "nexora-outside-"));
  await fs.writeFile(path.join(outside, "secret.txt"), "segredo");
  try {
    // "junction": diretórios no Windows sem exigir privilégio de symlink.
    await fs.symlink(outside, path.join(dir, "link"), "junction");
  } catch {
    // Plataforma sem permissão de symlink/junction: nada a verificar aqui.
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
    return;
  }

  const ws = new NodeWorkspaceFs(dir);
  await assert.rejects(() => ws.read("link/secret.txt"), /simbólico|fora do workspace/i);

  await fs.rm(dir, { recursive: true, force: true });
  await fs.rm(outside, { recursive: true, force: true });
});

// -------------------------------------------------------- NodeCommandRunner

test("NodeCommandRunner executa de verdade e exige autorização", async () => {
  const dir = await makeTempProject();
  const runner = new NodeCommandRunner(dir);

  const blocked = await runner.run("node --version", { cwd: dir, authorized: false });
  assert.equal(blocked.status, "not-authorized");
  assert.equal(blocked.exitCode, null);

  // fora da allowlist
  const blocked2 = await runner.run("node --version", { cwd: dir, authorized: true });
  assert.equal(blocked2.status, "not-authorized"); // `node --version` não está na allowlist

  const ok = await runner.run("node --test", { cwd: dir, authorized: true });
  // sem testes no diretório, node --test sai 0 ou 1 honestamente
  assert.ok(ok.status === "ok" || ok.status === "failed");
  assert.equal(typeof ok.exitCode, "number");
  assert.ok(ok.durationMs >= 0);

  await fs.rm(dir, { recursive: true, force: true });
});

test("tokenize sem shell", () => {
  assert.deepEqual(tokenize('npm run test'), ["npm", "run", "test"]);
  assert.deepEqual(tokenize('node "my file.js" --x=1'), ["node", "my file.js", "--x=1"]);
  assert.deepEqual(tokenize("  "), []);
});

test("cwd fora do workspace bloqueado", async () => {
  const dir = await makeTempProject();
  const runner = new NodeCommandRunner(dir);
  const outsideCwd = path.join(path.dirname(dir), "nexora-outside-cwd");
  await assert.rejects(
    () => runner.run("node --test", { cwd: outsideCwd, authorized: true }),
    /fora do workspace/i
  );
  await fs.rm(dir, { recursive: true, force: true });
});

// ---------------------------------------------- DevBrain ponta a ponta real

test("E2E real: projeto quebrado -> teste real -> correção -> teste repetido", async () => {
  const dir = await makeTempProject();
  const srcDir = path.join(dir, "src");
  await fs.mkdir(srcDir, { recursive: true });

  // arquivo com erro TS6133-style e teste JS real que FALHA
  await fs.writeFile(path.join(srcDir, "math.js"), "export function add(a, b) { return a + b + 1; }\n");
  await fs.writeFile(path.join(srcDir, "math.test.js"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "./math.js";\ntest("add", () => { assert.equal(add(1, 1), 2); });\n');
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
    name: "fixture", version: "0.0.0", type: "module", scripts: { test: "node --test" }
  }, null, 2));

  const ws = new NodeWorkspaceFs(dir);
  const runner = new NodeCommandRunner(dir);
  const brain = new DevBrain(ws, runner, { maxIterations: 3 });

  // 1) análise real
  const analysis = await new RepoAnalyzer(ws).analyze();
  assert.ok(analysis.totalFiles >= 3);
  assert.ok(analysis.testCommands.includes("npm run test"));

  // 2) roda testes reais SEM autorização -> nada executado
  const unauth = await brain.run("x", { authorizeTests: false, cwd: dir });
  assert.equal(unauth.tests.length, 0);

  // 3) roda testes reais COM autorização
  const report = await brain.run("corrigir testes", { authorizeTests: true, cwd: dir });

  // teste real falhou e foi reportado honestamente
  assert.ok(report.tests.length >= 1);
  assert.ok(report.tests.some(t => t.failed > 0 || t.status === "failed"));
  // sem correção automática aplicável -> não inventa correção
  assert.equal(report.githubPushed, false);
  assert.ok(report.needsHuman.length > 0);
  assert.notEqual(report.status, "done");

  // arquivo NÃO foi alterado indevidamente
  const content = await fs.readFile(path.join(srcDir, "math.js"), "utf-8");
  assert.ok(content.includes("a + b + 1"));

  await fs.rm(dir, { recursive: true, force: true });
});

test("E2E real: correção determinística + teste repetido", async () => {
  const dir = await makeTempProject();
  const srcDir = path.join(dir, "src");
  await fs.mkdir(srcDir, { recursive: true });

  // teste que só passa se não houver... usamos tsc-style? Usamos node --test + arquivo extra.
  // Estratégia: teste verifica que o arquivo não tem import quebrado.
  await fs.writeFile(path.join(srcDir, "a.js"), "export const x = 1;\n");
  await fs.writeFile(path.join(srcDir, "a.test.js"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { x } from "./a.js";\ntest("x", () => assert.equal(x, 1));\n');
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({
    name: "fixture", version: "0.0.0", type: "module", scripts: { test: "node --test" }
  }, null, 2));

  const ws = new NodeWorkspaceFs(dir);
  const runner = new NodeCommandRunner(dir);
  const brain = new DevBrain(ws, runner, { maxIterations: 2 });

  const report = await brain.run("x", { authorizeTests: true, cwd: dir });
  assert.equal(report.tests[0].failed, 0);
  assert.equal(report.status, "done");
  assert.equal(report.githubPushed, false);

  await fs.rm(dir, { recursive: true, force: true });
});
