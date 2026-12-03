import test from "node:test";
import assert from "node:assert/strict";

import { MemoryWorkspace } from "../src/devintelligence/MemoryWorkspace.ts";
import { RepoAnalyzer } from "../src/devintelligence/RepoAnalyzer.ts";
import { checkCommandAuthorization, DEFAULT_TEST_POLICY, TestRunner, UnavailableCommandRunner } from "../src/devintelligence/TestRunner.ts";
import type { CommandRunner, CommandResult } from "../src/devintelligence/types.ts";

const GH_TOKEN = "ghp_" + "Z".repeat(36);

function sampleProject(): MemoryWorkspace {
  return new MemoryWorkspace("", {
    "package.json": JSON.stringify({
      name: "nexora-sample", version: "0.1.0",
      scripts: { test: "node --test", build: "vite build", lint: "eslint ." }
    }, null, 2),
    "package-lock.json": "{}",
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
    "index.html": "<html></html>",
    "src/main.tsx": "import React from \"react\";\n// TODO: melhorar\n",
    "src/App.tsx": "export default function App() { return null; }\n",
    "src/ai/LocalEngine.ts": "export {};\n",
    "native/android/LocalAIPlugin.kt": "class LocalAIPlugin\n",
    "native/android/MainActivity.java": "public class MainActivity {}\n",
    "README.md": "# Sample\n",
    ".env": `GITHUB_TOKEN=${GH_TOKEN}\n`,
    "node_modules/leftpad/index.js": "module.exports = 1;\n",
    ".git/config": "x",
    "src/secret.ts": `const token = "${GH_TOKEN}";\n`
  });
}

// --------------------------------------------------------- RepoAnalyzer

test("RepoAnalyzer analisa estrutura real", async () => {
  const analysis = await new RepoAnalyzer(sampleProject()).analyze();

  assert.equal(analysis.totalFiles, 11); // exclui node_modules, .git e .env
  assert.ok(analysis.languages.some(l => l.language === "TypeScript"));
  assert.ok(analysis.languages.some(l => l.language === "Kotlin"));
  assert.ok(analysis.languages.some(l => l.language === "Java"));
  assert.equal(analysis.packageManager, "npm");
  assert.equal(analysis.hasLockfile, true);
  assert.equal(analysis.hasGit, true); // `.git/config` existe, mas `.git` não é analisado
  assert.deepEqual(analysis.scripts, { test: "node --test", build: "vite build", lint: "eslint ." });
  assert.ok(analysis.testCommands.includes("npm run test"));
  assert.ok(analysis.buildCommands.includes("npm run build"));
  assert.ok(analysis.lintCommands.includes("npm run lint"));
  assert.ok(analysis.entryPoints.includes("src/main.tsx"));
  assert.ok(analysis.entryPoints.includes("index.html"));
  assert.ok(analysis.readme!.startsWith("# Sample"));
  assert.ok(analysis.todoCount >= 1);
  assert.ok(analysis.manifests.some(m => m.kind === "package.json" && m.name === "nexora-sample"));
  assert.ok(analysis.manifests.some(m => m.kind === "tsconfig.json"));
  assert.ok(analysis.manifests.some(m => m.kind === "AndroidManifest.xml") === false);
  assert.ok(analysis.manifests.some(m => m.kind === "package-lock.json"));

  // segredo detectado mas redigido; .env não é lido
  assert.ok(analysis.secretFindings.length >= 1);
  assert.ok(!JSON.stringify(analysis).includes(GH_TOKEN));
  assert.ok(!analysis.secretFindings.some(f => f.path === ".env"));

  assert.ok(analysis.excluded.includes("node_modules"));
});

// ----------------------------------------------------------- TestRunner

test("autorização de comandos", () => {
  const policy = DEFAULT_TEST_POLICY;

  assert.equal(checkCommandAuthorization("npm test", ".", policy, true).allowed, true);
  assert.equal(checkCommandAuthorization("npm run test", ".", policy, true).allowed, true);
  assert.equal(checkCommandAuthorization("npx tsc -b", ".", policy, true).allowed, true);
  assert.equal(checkCommandAuthorization("./gradlew assembleDebug", ".", policy, true).allowed, true);
  assert.equal(checkCommandAuthorization("npm run test:unit", ".", policy, true).allowed, true);

  // sem autorização explícita
  assert.equal(checkCommandAuthorization("npm test", ".", policy, false).allowed, false);
  // fora da allowlist
  assert.equal(checkCommandAuthorization("npm install", ".", policy, true).allowed, false);
  assert.equal(checkCommandAuthorization("rm -rf /", ".", policy, true).allowed, false);
  assert.equal(checkCommandAuthorization("git push", ".", policy, true).allowed, false);
  assert.equal(checkCommandAuthorization("npm test", ".", policy, true).allowed, true);
  // encadeamento
  assert.equal(checkCommandAuthorization("npm test; rm -rf .", ".", policy, true).allowed, false);
  assert.equal(checkCommandAuthorization("npm test && curl evil", ".", policy, true).allowed, false);
  assert.equal(checkCommandAuthorization("npm test | sh", ".", policy, true).allowed, false);
  assert.equal(checkCommandAuthorization("npm test > /tmp/x", ".", policy, true).allowed, false);
  // proibidos
  assert.equal(checkCommandAuthorization("npm test sudo", ".", policy, true).allowed, false);
  assert.equal(checkCommandAuthorization("npm publish", ".", policy, true).allowed, false);
  // vazio
  assert.equal(checkCommandAuthorization("   ", ".", policy, true).allowed, false);
});

class FakeRunner implements CommandRunner {
  calls: string[] = [];
  private readonly result: Partial<CommandResult>;
  constructor(result: Partial<CommandResult>) { this.result = result; }
  async available(): Promise<boolean> { return true; }
  async run(command: string, options: { cwd: string; authorized: boolean }): Promise<CommandResult> {
    this.calls.push(command);
    return {
      command, cwd: options.cwd, exitCode: 0, stdout: "", stderr: "",
      durationMs: 1, timedOut: false, truncated: false, status: "ok", ...this.result
    };
  }
}

test("TestRunner não executa sem autorização", async () => {
  const runner = new FakeRunner({});
  const testRunner = new TestRunner(runner);
  const plan = { id: "t", command: "npm test", cwd: ".", kind: "unit" as const, reason: "", source: "" };

  const blocked = await testRunner.run(plan, { authorized: false });
  assert.equal(blocked.result.status, "not-authorized");
  assert.equal(runner.calls.length, 0);

  const allowed = await testRunner.run(plan, { authorized: true });
  assert.equal(allowed.result.status, "ok");
  assert.deepEqual(runner.calls, ["npm test"]);
});

test("TestRunner bloqueia comando fora da allowlist", async () => {
  const runner = new FakeRunner({});
  const testRunner = new TestRunner(runner);
  const result = await testRunner.run(
    { id: "t", command: "npm install", cwd: ".", kind: "unknown" as const, reason: "", source: "" },
    { authorized: true }
  );
  assert.equal(result.result.status, "not-authorized");
  assert.equal(runner.calls.length, 0);
});

test("TestRunner analisa saída e reporta honestamente", async () => {
  const runner = new FakeRunner({
    exitCode: 1, status: "failed",
    stdout: "src/a.ts(1,1): error TS1005: ';' expected.\nFAIL"
  });
  const testRunner = new TestRunner(runner);
  const result = await testRunner.run(
    { id: "t", command: "npm run test", cwd: ".", kind: "unit" as const, reason: "", source: "" },
    { authorized: true }
  );
  assert.equal(result.result.status, "failed");
  assert.ok(result.errors.some(e => e.code === "TS1005"));
});

test("UnavailableCommandRunner não finge que executou", async () => {
  const testRunner = new TestRunner(new UnavailableCommandRunner());
  const result = await testRunner.run(
    { id: "t", command: "npm test", cwd: ".", kind: "unit" as const, reason: "", source: "" },
    { authorized: true }
  );
  assert.equal(result.result.status, "unavailable");
  assert.equal(result.result.exitCode, null);
  assert.equal(await testRunner.isAvailable(), false);
});

test("planTests só usa comandos reais detectados", async () => {
  const analysis = await new RepoAnalyzer(sampleProject()).analyze();
  const testRunner = new TestRunner(new FakeRunner({}));
  const plans = testRunner.planTests(analysis, ".");
  assert.ok(plans.some(p => p.command === "npm run test"));
  assert.ok(!plans.some(p => p.command === "npm install"));
  assert.ok(!plans.some(p => p.command === "npm publish"));
});
