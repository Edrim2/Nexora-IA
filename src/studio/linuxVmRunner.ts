import { checkCommandAuthorization, DEFAULT_TEST_POLICY, type TestPolicy } from "../devintelligence/TestRunner.ts";
import type { CommandResult, CommandRunner } from "../devintelligence/types.ts";
import { linuxVm } from "./linuxVm.ts";

/**
 * Executa comandos no terminal Linux embutido (v86/WebAssembly).
 * A VM é um sandbox isolado do dispositivo, mas ainda exige autorização explícita.
 */
export class LinuxVmCommandRunner implements CommandRunner {
  private readonly policy: TestPolicy;
  private readonly allowAnyShellCommand: boolean;

  constructor(options: { policy?: TestPolicy; allowAnyShellCommand?: boolean } = {}) {
    this.policy = options.policy ?? DEFAULT_TEST_POLICY;
    // No sandbox da VM permitimos comandos shell gerais (com bloqueios básicos).
    this.allowAnyShellCommand = options.allowAnyShellCommand ?? true;
  }

  async available(): Promise<boolean> {
    return true;
  }

  async run(
    command: string,
    options: {
      cwd: string;
      authorized: boolean;
      timeoutMs?: number;
      env?: Record<string, string>;
    }
  ): Promise<CommandResult> {
    const started = Date.now();
    const trimmed = command.trim();

    if (!options.authorized) {
      return {
        command: trimmed,
        cwd: options.cwd,
        exitCode: null,
        stdout: "",
        stderr: "",
        durationMs: 0,
        timedOut: false,
        truncated: false,
        status: "not-authorized",
        reason: "Execução não autorizada pelo usuário."
      };
    }

    if (!trimmed) {
      return {
        command: trimmed,
        cwd: options.cwd,
        exitCode: null,
        stdout: "",
        stderr: "",
        durationMs: 0,
        timedOut: false,
        truncated: false,
        status: "failed",
        reason: "Comando vazio."
      };
    }

    // Bloqueios básicos mesmo no sandbox.
    const denied = ["rm -rf /", "mkfs", "> /dev/sd", "dd if=", "shutdown", "reboot", ":(){", "halt", "poweroff"];
    for (const pattern of denied) {
      if (trimmed.includes(pattern)) {
        return {
          command: trimmed,
          cwd: options.cwd,
          exitCode: null,
          stdout: "",
          stderr: "",
          durationMs: 0,
          timedOut: false,
          truncated: false,
          status: "not-authorized",
          reason: `Comando bloqueado por segurança: ${pattern}`
        };
      }
    }

    // Quando não for "qualquer shell", aplica a allowlist padrão.
    if (!this.allowAnyShellCommand) {
      const check = checkCommandAuthorization(trimmed, options.cwd, this.policy, options.authorized);
      if (!check.allowed) {
        return {
          command: trimmed,
          cwd: options.cwd,
          exitCode: null,
          stdout: "",
          stderr: "",
          durationMs: 0,
          timedOut: false,
          truncated: false,
          status: "not-authorized",
          reason: check.reason
        };
      }
    }

    try {
      const fullCommand = options.cwd && options.cwd !== "/workspace"
        ? `cd ${shellQuote(options.cwd)} && ${trimmed}`
        : trimmed;
      const output = await linuxVm.runCommand(fullCommand, {
        timeoutMs: options.timeoutMs ?? this.policy.timeoutMs
      });
      return {
        command: trimmed,
        cwd: options.cwd || "/workspace",
        exitCode: 0,
        stdout: output,
        stderr: "",
        durationMs: Date.now() - started,
        timedOut: false,
        truncated: false,
        status: "ok"
      };
    } catch (error) {
      return {
        command: trimmed,
        cwd: options.cwd || "/workspace",
        exitCode: null,
        stdout: "",
        stderr: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - started,
        timedOut: false,
        truncated: false,
        status: "unavailable",
        reason: error instanceof Error ? error.message : String(error)
      };
    }
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
