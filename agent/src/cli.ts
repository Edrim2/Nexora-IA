/**
 * nexora-agent — CLI do NEXORA DEV INTELLIGENCE.
 *
 * Roda em Node (desktop ou terminal Android). Não envia nada ao GitHub.
 * Nenhum comando é executado sem `--authorize`.
 *
 * Uso:
 *   node agent/src/cli.ts analyze <dir>
 *   node agent/src/cli.ts run "objetivo" <dir> [--authorize] [--mode=apply|propose|dry-run] [--max-iterations=3]
 *   node agent/src/cli.ts test <dir> [--authorize]
 */
import path from "node:path";

import { DevBrain } from "../../src/devintelligence/DevBrain.ts";
import { NodeCommandRunner } from "./NodeCommandRunner.ts";
import { NodeWorkspaceFs } from "./NodeWorkspaceFs.ts";
import { ProjectMemory } from "../../src/devintelligence/ProjectMemory.ts";
import { JsonFileMemoryStore } from "./JsonFileMemoryStore.ts";
import { redactSecrets } from "../../src/devintelligence/secrets.ts";

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const flags = parseFlags(rest);
  const positional = rest.filter(a => !a.startsWith("--"));

  if (command === "analyze") {
    const dir = positional[0] ?? ".";
    const fs = new NodeWorkspaceFs(path.resolve(dir));
    const { RepoAnalyzer } = await import("../../src/devintelligence/RepoAnalyzer.ts");
    const analysis = await new RepoAnalyzer(fs).analyze();
    process.stdout.write(JSON.stringify(analysis, null, 2) + "\n");
    return 0;
  }

  if (command === "run") {
    const goal = positional[0];
    const dir = path.resolve(positional[1] ?? ".");
    if (!goal) {
      process.stderr.write("Uso: nexora-agent run \"objetivo\" <dir> [--authorize]\n");
      return 2;
    }

    const fs = new NodeWorkspaceFs(dir);
    const runner = new NodeCommandRunner(dir);
    const memory = new ProjectMemory(
      path.basename(dir),
      new JsonFileMemoryStore(path.join(dir, ".nexora-memory", "memory.json"))
    );

    const brain = new DevBrain(fs, runner, { maxIterations: Number(flags["max-iterations"] ?? 3) });

    process.stderr.write(`[nexora-agent] analisando ${dir}\n`);
    if (!flags.authorize) {
      process.stderr.write("[nexora-agent] testes NÃO serão executados sem --authorize\n");
    }

    const report = await brain.run(goal, {
      authorizeTests: Boolean(flags.authorize),
      mode: (flags.mode as "apply" | "propose" | "dry-run" | undefined) ?? "apply",
      cwd: dir,
      memory
    });

    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return report.status === "done" ? 0 : 1;
  }

  if (command === "test") {
    const dir = path.resolve(positional[0] ?? ".");
    const fs = new NodeWorkspaceFs(dir);
    const runner = new NodeCommandRunner(dir);
    const { TestRunner } = await import("../../src/devintelligence/TestRunner.ts");
    const { RepoAnalyzer } = await import("../../src/devintelligence/RepoAnalyzer.ts");

    const analysis = await new RepoAnalyzer(fs).analyze();
    const testRunner = new TestRunner(runner);
    const plans = testRunner.planTests(analysis, dir);
    const summary = await testRunner.runAll(plans, { authorized: Boolean(flags.authorize) });

    process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
    return summary.status === "ok" ? 0 : 1;
  }

  process.stderr.write(
    "Comandos: analyze <dir> | run \"objetivo\" <dir> [--authorize] [--mode=apply|propose|dry-run] | test <dir> [--authorize]\n"
  );
  return 2;
}

function parseFlags(args: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (const arg of args) {
    if (!arg.startsWith("--")) continue;
    const body = arg.slice(2);
    const eq = body.indexOf("=");
    if (eq === -1) flags[body] = true;
    else flags[body.slice(0, eq)] = body.slice(eq + 1);
  }
  return flags;
}

main(process.argv.slice(2))
  .then(code => { process.exitCode = code; })
  .catch(error => {
    process.stderr.write(redactSecrets(error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
