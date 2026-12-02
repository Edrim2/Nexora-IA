import { Debugger } from "./Debugger.ts";
import type {
  CommandResult,
  CommandRunner,
  RepoAnalysis,
  TestPlan,
  TestResult,
  TestRunSummary
} from "./types.ts";

// ------------------------------------------------------------- autorização

export interface TestPolicy {
  /** Prefixos de comando permitidos. Vazio = nada permitido. */
  allowedCommandPrefixes: string[];
  /** Comandos proibidos explicitamente (match por substring). */
  deniedCommandPatterns: string[];
  /** Raízes permitidas para `cwd`. */
  allowedCwdRoots: string[];
  timeoutMs: number;
  maxOutputBytes: number;
}

export const DEFAULT_TEST_POLICY: TestPolicy = {
  allowedCommandPrefixes: [
    "npm test", "npm run test", "npm run build", "npm run lint", "npm run typecheck",
    "npx tsc", "npx vitest", "npx jest", "node --test", "node test",
    "yarn test", "yarn build", "pnpm test", "pnpm build",
    "./gradlew test", "./gradlew assembleDebug", "./gradlew lint", "./gradlew check",
    "gradlew test", "gradlew assembleDebug", "gradlew lint", "gradlew check",
    "npx cap sync", "npx cap build"
  ],
  deniedCommandPatterns: [
    "rm -rf", "sudo", "curl ", "wget ", "git push", "npm publish",
    "chmod 777", "mkfs", ":(){", "> /dev/sd", "dd if=", "shutdown", "reboot"
  ],
  allowedCwdRoots: [],
  timeoutMs: 300_000,
  maxOutputBytes: 200_000
};

export interface AuthorizationCheck {
  allowed: boolean;
  reason?: string;
}

/** Um comando só roda se estiver explicitamente autorizado E na allowlist. */
export function checkCommandAuthorization(
  command: string,
  cwd: string,
  policy: TestPolicy,
  authorized: boolean
): AuthorizationCheck {
  if (!authorized) {
    return { allowed: false, reason: "Execução não autorizada pelo usuário." };
  }

  const normalized = command.trim().replace(/\s+/g, " ");
  if (normalized === "") return { allowed: false, reason: "Comando vazio." };

  for (const denied of policy.deniedCommandPatterns) {
    if (normalized.includes(denied)) {
      return { allowed: false, reason: `Comando contém padrão proibido: ${denied}` };
    }
  }

  // Sem pipes/encadeamento para não escapar da allowlist.
  if (/[;|>&`$]/.test(normalized)) {
    return { allowed: false, reason: "Comando com encadeamento/redirecionamento não permitido." };
  }

  const allowed = policy.allowedCommandPrefixes.some(prefix => {
    if (normalized === prefix) return true;
    if (!normalized.startsWith(prefix)) return false;
    // `npm run test:unit`, `npx tsc -b`, ... mas nunca `npm run testfoo`
    const next = normalized.charAt(prefix.length);
    return next === " " || next === ":";
  });
  if (!allowed) {
    return { allowed: false, reason: `Comando fora da allowlist: ${normalized}` };
  }

  if (policy.allowedCwdRoots.length > 0) {
    const inside = policy.allowedCwdRoots.some(root => {
      const r = root.replace(/\/+$/, "");
      return cwd === r || cwd.startsWith(r + "/");
    });
    if (!inside) return { allowed: false, reason: `Diretório não autorizado: ${cwd}` };
  }

  return { allowed: true };
}

// ----------------------------------------------------------------- runner

/** Runner sem executor real: honesto, nunca finge que executou. */
export class UnavailableCommandRunner implements CommandRunner {
  private readonly reason: string;
  constructor(reason = "Nenhum executor de comandos disponível neste ambiente.") { this.reason = reason; }

  async available(): Promise<boolean> { return false; }

  async run(command: string, options: { cwd: string; authorized: boolean }): Promise<CommandResult> {
    return {
      command, cwd: options.cwd, exitCode: null, stdout: "", stderr: "",
      durationMs: 0, timedOut: false, truncated: false,
      status: "unavailable", reason: this.reason
    };
  }
}

/** Delega para um Nexora Dev Core local (HTTP) quando o usuário o configura. */
export interface BridgeHttpResponse { ok: boolean; status: number; text: string; json(): Promise<unknown>; }
export type BridgeFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<BridgeHttpResponse>;

const defaultBridgeFetch: BridgeFetch = async (url, init) => {
  const response = await fetch(url, init);
  const text = await response.text();
  return { ok: response.ok, status: response.status, text, json: async () => { try { return JSON.parse(text); } catch { return null; } } };
};

export class LocalAgentBridgeRunner implements CommandRunner {
  private readonly bridgeUrl: string;
  private readonly policy: TestPolicy;
  private readonly httpFetch: BridgeFetch;

  constructor(bridgeUrl: string, policy: TestPolicy = DEFAULT_TEST_POLICY, httpFetch: BridgeFetch = defaultBridgeFetch) {
    this.bridgeUrl = bridgeUrl;
    this.policy = policy;
    this.httpFetch = httpFetch;
  }

  async available(): Promise<boolean> {
    try {
      const response = await this.httpFetch(`${this.bridgeUrl.replace(/\/+$/, "")}/health`);
      return response.ok;
    } catch {
      return false;
    }
  }

  async run(
    command: string,
    options: { cwd: string; authorized: boolean; timeoutMs?: number; env?: Record<string, string> }
  ): Promise<CommandResult> {
    const check = checkCommandAuthorization(command, options.cwd, this.policy, options.authorized);
    if (!check.allowed) {
      return {
        command, cwd: options.cwd, exitCode: null, stdout: "", stderr: "",
        durationMs: 0, timedOut: false, truncated: false,
        status: "not-authorized", reason: check.reason
      };
    }

    const started = Date.now();
    try {
      const response = await this.httpFetch(`${this.bridgeUrl.replace(/\/+$/, "")}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          command, cwd: options.cwd,
          timeoutMs: options.timeoutMs ?? this.policy.timeoutMs,
          env: options.env ?? {},
          authorized: true
        })
      });

      if (!response.ok) {
        return {
          command, cwd: options.cwd, exitCode: null, stdout: "", stderr: `HTTP ${response.status}`,
          durationMs: Date.now() - started, timedOut: false, truncated: false,
          status: "unavailable", reason: `Executor respondeu HTTP ${response.status}.`
        };
      }

      const data = await response.json() as Partial<CommandResult>;
      return {
        command, cwd: options.cwd,
        exitCode: data.exitCode ?? null,
        stdout: data.stdout ?? "",
        stderr: data.stderr ?? "",
        durationMs: data.durationMs ?? Date.now() - started,
        timedOut: data.timedOut ?? false,
        truncated: data.truncated ?? false,
        status: (data.status ?? (data.exitCode === 0 ? "ok" : "failed"))
      };
    } catch (error) {
      return {
        command, cwd: options.cwd, exitCode: null, stdout: "",
        stderr: error instanceof Error ? error.message : "Falha ao contatar executor.",
        durationMs: Date.now() - started, timedOut: false, truncated: false,
        status: "unavailable", reason: "Executor local indisponível."
      };
    }
  }
}

// -------------------------------------------------------------- TestRunner

export class TestRunner {
  private readonly debuggerEngine = new Debugger();

  private readonly commandRunner: CommandRunner;
  private readonly policy: TestPolicy;

  constructor(commandRunner: CommandRunner, policy: TestPolicy = DEFAULT_TEST_POLICY) {
    this.commandRunner = commandRunner;
    this.policy = policy;
  }

  getPolicy(): TestPolicy { return { ...this.policy }; }

  async isAvailable(): Promise<boolean> { return this.commandRunner.available(); }

  /** Detecta testes a partir da análise do repositório. Não inventa comandos. */
  planTests(analysis: RepoAnalysis, cwd = ""): TestPlan[] {
    const plans: TestPlan[] = [];
    const root = cwd || analysis.root;

    for (const command of analysis.testCommands) {
      plans.push({
        id: `test-${plans.length + 1}`,
        command, cwd: root, kind: "unit",
        reason: "Comando de teste detectado no projeto.",
        source: analysis.packageManager ? `${analysis.packageManager} scripts` : "manifesto"
      });
    }

    // Typecheck se houver TypeScript + tsconfig.
    const hasTsconfig = analysis.manifests.some(m => m.kind === "tsconfig.json");
    const hasTypescript = analysis.languages.some(l => l.language === "TypeScript");
    if (hasTsconfig && hasTypescript) {
      plans.push({
        id: `test-typecheck-${plans.length + 1}`,
        command: "npx tsc -b", cwd: root, kind: "typecheck",
        reason: "Projeto TypeScript com tsconfig.",
        source: "tsconfig.json"
      });
    }

    return plans;
  }

  /** Executa um plano. Exige `authorized: true` e allowlist. */
  async run(plan: TestPlan, options: { authorized: boolean } ): Promise<TestResult> {
    const check = checkCommandAuthorization(plan.command, plan.cwd, this.policy, options.authorized);

    if (!check.allowed) {
      return {
        plan,
        result: {
          command: plan.command, cwd: plan.cwd, exitCode: null, stdout: "", stderr: "",
          durationMs: 0, timedOut: false, truncated: false,
          status: "not-authorized", reason: check.reason
        },
        errors: []
      };
    }

    const result = await this.commandRunner.run(plan.command, {
      cwd: plan.cwd,
      authorized: true,
      timeoutMs: this.policy.timeoutMs
    });

    const output = `${result.stdout}\n${result.stderr}`;
    return { plan, result, errors: this.debuggerEngine.detect(output) };
  }

  async runAll(plans: TestPlan[], options: { authorized: boolean }): Promise<TestRunSummary> {
    const started = Date.now();
    const results: TestResult[] = [];

    for (const plan of plans) {
      results.push(await this.run(plan, options));
    }

    const passed = results.filter(r => r.result.status === "ok" && r.result.exitCode === 0).length;
    const unavailable = results.filter(r => r.result.status === "unavailable").length;
    const notAuthorized = results.filter(r => r.result.status === "not-authorized").length;
    const failed = results.length - passed - unavailable - notAuthorized;

    let status: TestRunSummary["status"] = "ok";
    if (notAuthorized > 0 && passed === 0 && failed === 0 && unavailable === 0) status = "not-authorized";
    else if (unavailable > 0 && passed === 0 && failed === 0) status = "unavailable";
    else if (failed > 0 || notAuthorized > 0) status = "failed";

    return {
      results,
      passed,
      failed: Math.max(0, failed),
      total: results.length,
      status,
      durationMs: Date.now() - started
    };
  }
}
