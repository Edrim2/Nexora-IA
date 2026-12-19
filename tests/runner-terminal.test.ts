import test from "node:test";
import assert from "node:assert/strict";

import { createRunnerTerminal } from "../src/runtime/runnerTerminal.ts";
import type { CommandResult, CommandRunner } from "../src/devintelligence/types.ts";

function fakeRunner(result: Partial<CommandResult>): CommandRunner & { calls: Array<{ command: string; options: unknown }> } {
  const calls: Array<{ command: string; options: unknown }> = [];
  return {
    calls,
    async available() { return true; },
    async run(command, options) {
      calls.push({ command, options });
      return {
        command, cwd: options.cwd, exitCode: 0, stdout: "", stderr: "",
        durationMs: 1, timedOut: false, truncated: false, status: "ok",
        ...result
      };
    }
  };
}

test("runner terminal devolve saída combinada", async () => {
  const runner = fakeRunner({ stdout: "linha 1", stderr: "aviso" });
  const terminal = createRunnerTerminal(runner, { cwd: "/projeto" });
  const out = await terminal.run("npm test", { timeoutMs: 1000 });
  assert.equal(out, "linha 1\naviso");
  const call = runner.calls[0] as { command: string; options: { cwd: string; authorized: boolean; timeoutMs: number } };
  assert.equal(call.command, "npm test");
  assert.equal(call.options.cwd, "/projeto");
  assert.equal(call.options.authorized, true);
  assert.equal(call.options.timeoutMs, 1000);
});

test("runner terminal transforma falha em erro com a saída", async () => {
  const runner = fakeRunner({ exitCode: 1, status: "failed", stdout: "1 teste falhou", stderr: "AssertionError" });
  const terminal = createRunnerTerminal(runner);
  await assert.rejects(
    () => terminal.run("npm test"),
    /Comando falhou \(exit 1\)[\s\S]*1 teste falhou[\s\S]*AssertionError/
  );
});

test("runner terminal não esconde comando não autorizado", async () => {
  const runner = fakeRunner({ status: "not-authorized", reason: "fora da allowlist", exitCode: null });
  const terminal = createRunnerTerminal(runner);
  await assert.rejects(() => terminal.run("rm -rf /"), /fora da allowlist/);
});

test("runner terminal reporta executor indisponível", async () => {
  const runner = fakeRunner({ status: "unavailable", reason: "sem servidor", exitCode: null });
  const terminal = createRunnerTerminal(runner);
  await assert.rejects(() => terminal.run("npm test"), /sem servidor/);
});
