import type { CommandRunner } from "../devintelligence/types.ts";
import type { MissionTerminal } from "./MissionRunner.ts";

/**
 * Adapta um `CommandRunner` (ex.: NEXORA Dev Core remoto com toolchain real)
 * ao contrato do terminal das missões.
 *
 * É o caminho recomendado para TESTAR projetos de verdade: a VM Linux embutida
 * é BusyBox e não tem Node/Python/Git, mas um Dev Core na VPS/PC tem.
 */
export interface RunnerTerminalOptions {
  cwd?: string;
  authorized?: boolean;
  timeoutMs?: number;
}

export function createRunnerTerminal(
  runner: CommandRunner,
  options: RunnerTerminalOptions = {}
): MissionTerminal {
  return {
    async run(command, runOptions) {
      const result = await runner.run(command, {
        cwd: options.cwd ?? "/workspace",
        authorized: options.authorized ?? true,
        timeoutMs: runOptions?.timeoutMs ?? options.timeoutMs
      });

      const combined = [result.stdout, result.stderr].filter(Boolean).join("\n").trimEnd();

      if (result.status === "not-authorized") {
        throw new Error(result.reason ?? "Comando não autorizado pelo executor.");
      }
      if (result.status === "unavailable") {
        throw new Error(result.reason ?? "Executor indisponível.");
      }
      if (result.status === "failed" || (result.exitCode !== null && result.exitCode !== 0)) {
        const reason = result.reason ? `\n${result.reason}` : "";
        throw new Error(`Comando falhou (exit ${result.exitCode ?? "?"}).${reason}\n${combined}`.trim());
      }

      return combined;
    }
  };
}
