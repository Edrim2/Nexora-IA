/**
 * NodeCommandRunner — execução real de comandos autorizados.
 *
 * - `authorized` obrigatório;
 * - allowlist + denylist reutilizadas de `TestRunner.ts`;
 * - `cwd` confinado dentro de `workspaceRoot`;
 * - sem shell (`shell: false`) — comando é tokenizado;
 * - timeout;
 * - saída truncada;
 * - variáveis de ambiente sensíveis não são repassadas.
 */
import { spawn } from "node:child_process";
import path from "node:path";

import { checkCommandAuthorization, DEFAULT_TEST_POLICY, type TestPolicy } from "../../src/devintelligence/TestRunner.ts";
import type { CommandResult, CommandRunner } from "../../src/devintelligence/types.ts";

const SENSITIVE_ENV = /(token|secret|password|passwd|key|credential|auth)/i;

export class NodeCommandRunner implements CommandRunner {
  private readonly policy: TestPolicy;
  private readonly workspaceRoot: string;

  constructor(workspaceRoot: string, policy: TestPolicy = DEFAULT_TEST_POLICY) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.policy = {
      ...policy,
      allowedCwdRoots: policy.allowedCwdRoots.length > 0 ? policy.allowedCwdRoots : [this.workspaceRoot]
    };
  }

  async available(): Promise<boolean> { return true; }

  async run(
    command: string,
    options: { cwd: string; authorized: boolean; timeoutMs?: number; env?: Record<string, string> }
  ): Promise<CommandResult> {
    const started = Date.now();
    const cwdAbsolute = this.resolveCwd(options.cwd);

    const check = checkCommandAuthorization(command, cwdAbsolute, this.policy, options.authorized);
    if (!check.allowed) {
      return {
        command, cwd: cwdAbsolute, exitCode: null, stdout: "", stderr: check.reason ?? "não autorizado",
        durationMs: 0, timedOut: false, truncated: false, status: "not-authorized", reason: check.reason
      };
    }

    const argv = tokenize(command);
    if (argv.length === 0) {
      return { command, cwd: cwdAbsolute, exitCode: null, stdout: "", stderr: "comando vazio", durationMs: 0, timedOut: false, truncated: false, status: "not-authorized" };
    }

    const timeoutMs = options.timeoutMs ?? this.policy.timeoutMs;
    const env = buildSafeEnv(options.env);

    return new Promise<CommandResult>(resolve => {
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let settled = false;

      // No Windows, npm/npx/yarn/pnpm são arquivos .cmd: o spawn direto sem
      // shell é recusado pelo Node (CVE-2024-27980), então esses comandos
      // específicos rodam via shell com o executável .cmd resolvido.
      const isWindows = process.platform === "win32";
      const usesCmdShim = isWindows && ["npm", "npx", "yarn", "pnpm"].includes(argv[0]);
      const executable = usesCmdShim ? `${argv[0]}.cmd` : argv[0];
      const child = spawn(executable, argv.slice(1), {
        cwd: cwdAbsolute,
        shell: usesCmdShim,
        env,
        stdio: ["ignore", "pipe", "pipe"]
      });

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);

      child.stdout.on("data", chunk => { stdout += String(chunk); });
      child.stderr.on("data", chunk => { stderr += String(chunk); });

      const finish = (result: CommandResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      child.on("error", error => {
        finish({
          command, cwd: cwdAbsolute, exitCode: null, stdout, stderr: `${stderr}\n${error.message}`.trim(),
          durationMs: Date.now() - started, timedOut, truncated: false, status: "failed", reason: error.message
        });
      });

      child.on("close", code => {
        const max = this.policy.maxOutputBytes;
        const truncatedStdout = stdout.length > max ? stdout.slice(0, max) : stdout;
        const truncatedStderr = stderr.length > max ? stderr.slice(0, max) : stderr;
        finish({
          command, cwd: cwdAbsolute, exitCode: code,
          stdout: truncatedStdout, stderr: truncatedStderr,
          durationMs: Date.now() - started, timedOut,
          truncated: stdout.length > max || stderr.length > max,
          status: timedOut ? "failed" : code === 0 ? "ok" : "failed",
          reason: timedOut ? `Timeout após ${timeoutMs}ms.` : undefined
        });
      });
    });
  }

  private resolveCwd(cwd: string): string {
    const absolute = path.resolve(this.workspaceRoot, cwd);
    if (absolute !== this.workspaceRoot && !absolute.startsWith(this.workspaceRoot + path.sep)) {
      throw new Error(`Diretório de execução fora do workspace bloqueado: ${cwd}`);
    }
    return absolute;
  }
}

/** Tokenização simples sem shell. Suporta aspas. */
export function tokenize(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let has = false;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      has = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch; has = true;
    } else if (/\s/.test(ch)) {
      if (has) { tokens.push(current); current = ""; has = false; }
    } else {
      current += ch; has = true;
    }
  }
  if (has) tokens.push(current);
  return tokens;
}

function buildSafeEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // Herda só o essencial; segredos não são repassados.
  for (const key of ["PATH", "HOME", "LANG", "LC_ALL", "SYSTEMROOT", "TEMP", "TMP", "USERPROFILE", "APPDATA", "NODE_PATH", "JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (SENSITIVE_ENV.test(key)) continue;
    env[key] = value;
  }
  return env;
}
