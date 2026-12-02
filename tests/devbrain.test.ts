import test from "node:test";
import assert from "node:assert/strict";

import { MemoryWorkspace } from "../src/devintelligence/MemoryWorkspace.ts";
import { DevBrain } from "../src/devintelligence/DevBrain.ts";
import type { CommandRunner, CommandResult } from "../src/devintelligence/types.ts";

/**
 * Mundo real simulado com `node --test`, mas com executor controlado para
 * verificar o ciclo teste -> erro -> correção -> repetição -> relatório.
 */

class ScriptedRunner implements CommandRunner {
  calls: string[] = [];
  private readonly script: Array<(call: number) => Partial<CommandResult>>;
  constructor(script: Array<(call: number) => Partial<CommandResult>>) { this.script = script; }
  async available(): Promise<boolean> { return true; }
  async run(command: string, options: { cwd: string; authorized: boolean }): Promise<CommandResult> {
    const index = this.calls.length;
    this.calls.push(command);
    const produced = this.script[Math.min(index, this.script.length - 1)](index);
    return {
      command, cwd: options.cwd, exitCode: 0, stdout: "", stderr: "",
      durationMs: 1, timedOut: false, truncated: false, status: "ok", ...produced
    };
  }
}

const TS_ERROR = "src/a.ts(1,1): error TS6133: 'Foo' is declared but its value is never read.";

function project(): MemoryWorkspace {
  return new MemoryWorkspace("", {
    "package.json": JSON.stringify({ name: "p", scripts: { test: "node --test" } }),
    "src/a.ts": `import { Foo } from "./Foo";\nexport const x = 1;\n`,
    "src/Foo.ts": `export const Foo = 1;\n`
  });
}

test("DevBrain: analisar -> planejar -> testar -> corrigir -> repetir -> relatório", async () => {
  const fs = project();
  // 1ª execução falha com TS6133; depois que o import é removido, passa.
  const runner = new ScriptedRunner([
    () => ({ exitCode: 1, status: "failed", stdout: TS_ERROR }),
    () => ({ exitCode: 0, status: "ok", stdout: "ok 1" })
  ]);

  const brain = new DevBrain(fs, runner, { maxIterations: 3 });
  const report = await brain.run("Corrigir erros de TypeScript", { authorizeTests: true, cwd: "." });

  // análise real
  assert.ok(report.analysis);
  assert.equal(report.analysis!.totalFiles, 3);
  assert.ok(report.analysis!.testCommands.includes("npm run test"));

  // plano
  assert.ok(report.plan);
  assert.equal(report.plan!.goal, "Corrigir erros de TypeScript");
  assert.ok(report.plan!.steps.length > 0);

  // ciclo de testes repetido
  assert.ok(runner.calls.length >= 2, `esperava repetir testes, calls=${runner.calls.length}`);
  assert.equal(report.tests.length, 2);
  assert.equal(report.tests[0].failed, 1);
  assert.equal(report.tests[1].passed, 1);

  // correção real aplicada
  assert.ok(report.changes.length >= 1);
  const change = report.changes.find(c => c.path === "src/a.ts")!;
  assert.ok(change.before!.includes("Foo"));
  assert.ok(!change.after!.includes("./Foo"));
  assert.ok(change.diff.includes("-import { Foo } from \"./Foo\";"));
  assert.equal((await fs.read("src/a.ts")).includes("./Foo"), false);

  // relatório final honesto
  assert.equal(report.status, "done");
  assert.equal(report.githubPushed, false);
  assert.equal(report.aiAssisted, false);
  assert.ok(report.steps.length > 0);
  assert.ok(report.finishedAt >= report.startedAt);
  assert.ok(report.iterations >= 2);
});

test("DevBrain sem autorização de testes: não executa nada", async () => {
  const runner = new ScriptedRunner([() => ({})]);
  const brain = new DevBrain(project(), runner);
  const report = await brain.run("x");

  assert.equal(runner.calls.length, 0);
  assert.equal(report.tests.length, 0);
  assert.ok(report.notes.some(n => /NÃO executados|não autorizada/i.test(n)));
  assert.ok(report.needsHuman.length > 0);
  assert.notEqual(report.status, "done");
  assert.equal(report.githubPushed, false);
});

test("DevBrain modo propose não grava", async () => {
  const fs = project();
  const original = await fs.read("src/a.ts");
  const runner = new ScriptedRunner([
    () => ({ exitCode: 1, status: "failed", stdout: TS_ERROR }),
    () => ({ exitCode: 0, status: "ok" })
  ]);

  const brain = new DevBrain(fs, runner);
  const report = await brain.run("x", { authorizeTests: true, mode: "propose", cwd: "." });

  assert.equal(await fs.read("src/a.ts"), original);
  assert.ok(report.changes.every(c => c.message));
  assert.equal(report.status, "partial");
});

test("DevBrain para sem progresso", async () => {
  const runner = new ScriptedRunner([() => ({ exitCode: 1, status: "failed", stdout: TS_ERROR })]);
  const brain = new DevBrain(project(), runner, { maxIterations: 5 });
  const report = await brain.run("x", { authorizeTests: true, cwd: "." });

  // Não roda infinitamente.
  assert.ok(runner.calls.length <= 5);
  assert.ok(report.needsHuman.length > 0);
  assert.notEqual(report.status, "done");
});

test("DevBrain executor indisponível -> blocked, sem inventar", async () => {
  const runner: CommandRunner = {
    async available() { return false; },
    async run(command: string, options: { cwd: string; authorized: boolean }) {
      return {
        command, cwd: options.cwd, exitCode: null, stdout: "", stderr: "",
        durationMs: 0, timedOut: false, truncated: false, status: "unavailable"
      };
    }
  };

  const brain = new DevBrain(project(), runner);
  const report = await brain.run("x", { authorizeTests: true, cwd: "." });

  assert.equal(report.status, "blocked");
  assert.ok(report.notes.some(n => /indisponível/i.test(n)));
  assert.equal(report.githubPushed, false);
});

test("controle do agente: pause/resume/stop", async () => {
  const runner = new ScriptedRunner([() => ({ exitCode: 1, status: "failed", stdout: TS_ERROR })]);
  const brain = new DevBrain(project(), runner, { maxIterations: 10 });

  const seen: string[] = [];
  brain.control.onChange(state => seen.push(state));

  assert.equal(brain.control.getState(), "idle");
  brain.control.pause();
  assert.equal(brain.control.isPaused(), true);

  const promise = brain.run("x", { authorizeTests: true, cwd: "." });
  setTimeout(() => { brain.control.resume(); }, 20);
  setTimeout(() => { brain.control.stop(); }, 60);

  const report = await promise;
  assert.ok(["stopped", "done", "partial", "failed", "blocked"].includes(report.status), report.status);
  assert.ok(["stopped", "done", "error", "idle"].includes(brain.control.getState()), brain.control.getState());
  assert.ok(seen.length >= 1, JSON.stringify(seen));
  assert.ok(seen.includes("paused"), JSON.stringify(seen));
  assert.ok(seen.includes("running"), JSON.stringify(seen));
});

test("sem testes detectados, diz a verdade", async () => {
  const fs = new MemoryWorkspace("", { "README.md": "# x\n" });
  const brain = new DevBrain(fs, new ScriptedRunner([() => ({})]));
  const report = await brain.run("x", { authorizeTests: true, cwd: "." });

  assert.equal(report.tests.length, 0);
  assert.ok(report.notes.some(n => /Nenhum comando de teste/i.test(n)));
});
