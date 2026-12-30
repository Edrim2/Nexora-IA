import { AutoFix, type CodeAssistant } from "./AutoFix.ts";
import { CodeWriter } from "./CodeWriter.ts";
import { Debugger } from "./Debugger.ts";
import { ProjectMemory } from "./ProjectMemory.ts";
import { RepoAnalyzer } from "./RepoAnalyzer.ts";
import { TestRunner, type TestPolicy, DEFAULT_TEST_POLICY } from "./TestRunner.ts";
import type { CommandRunner } from "./types.ts";
import type {
  DetectedError,
  DevPlan,
  DevReport,
  FileChange,
  PlanStep,
  ReportStep,
  RepoAnalysis,
  TestRunSummary,
  WorkspaceFs
} from "./types.ts";
import { explainError } from "./friendlyExplanation.ts";

/**
 * DevBrain: coordenação das tarefas de desenvolvimento autônomo assistido.
 *
 * Ciclo:
 *   analisar -> planejar -> modificar -> executar testes autorizados ->
 *   analisar resultados -> corrigir -> repetir -> relatório final.
 *
 * Garantias:
 * - nenhum comando roda sem autorização explícita;
 * - nada é enviado ao GitHub (`githubPushed: false` sempre);
 * - toda alteração local vira `FileChange` com diff, `before` e `after`;
 * - sem motor de IA, `aiAssisted: false` e só heurísticas determinísticas;
 * - parada honesta: sem progresso, limite de iterações, pausa ou stop.
 */

export type ApplyMode = "apply" | "propose" | "dry-run";

export interface DevBrainOptions {
  /** Motor de IA opcional. Ausente = modo determinístico. */
  assistant?: CodeAssistant;
  /** `apply` grava; `propose` só gera diff; `dry-run` não grava. */
  mode?: ApplyMode;
  /** Autorização para executar testes/builds. Padrão: false. */
  authorizeTests?: boolean;
  /** Máximo de ciclos teste->correção. Padrão 3. */
  maxIterations?: number;
  /** Política de comandos. */
  testPolicy?: TestPolicy;
  /** Diretório de trabalho para comandos. */
  cwd?: string;
  /** Memória do projeto. */
  memory?: ProjectMemory;
  /** Comandos extras a executar além dos detectados. */
  extraTestCommands?: string[];
}

export type AgentState = "idle" | "running" | "paused" | "stopped" | "done" | "error";

/** Controle de execução do agente. */
export class AgentControl {
  private state: AgentState = "idle";
  private listeners = new Set<(state: AgentState) => void>();

  getState(): AgentState { return this.state; }
  isPaused(): boolean { return this.state === "paused"; }
  isStopped(): boolean { return this.state === "stopped"; }

  start(): void { if (this.state !== "paused") this.set("running"); }
  pause(): void { if (this.state !== "stopped") this.set("paused"); }
  resume(): void { if (this.state === "paused") this.set("running"); }
  stop(): void { this.set("stopped"); }
  reset(): void { this.set("idle"); }

  onChange(listener: (state: AgentState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Aguarda retomar se pausado; lança se parado. */
  async gate(): Promise<void> {
    while (this.state === "paused") {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (this.state === "stopped") throw new AgentStoppedError();
  }

  /** @internal */ set(state: AgentState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}

export class AgentStoppedError extends Error {
  constructor() {
    super("Execução interrompida pelo usuário.");
    this.name = "AgentStoppedError";
  }
}

let stepCounter = 0;

export class DevBrain {
  readonly control = new AgentControl();

  private readonly analyzer: RepoAnalyzer;
  private readonly writer: CodeWriter;
  private readonly autoFix: AutoFix;
  private readonly testRunner: TestRunner;
  private readonly debuggerEngine = new Debugger();

  private readonly fs: WorkspaceFs;
  private readonly commandRunner: CommandRunner;
  private readonly options: DevBrainOptions;

  constructor(
    fs: WorkspaceFs,
    commandRunner: CommandRunner,
    options: DevBrainOptions = {}
  ) {
    this.fs = fs;
    this.commandRunner = commandRunner;
    this.options = options;
    this.analyzer = new RepoAnalyzer(fs);
    this.writer = new CodeWriter(fs);
    this.autoFix = new AutoFix(fs, options.assistant);
    this.testRunner = new TestRunner(commandRunner, options.testPolicy ?? DEFAULT_TEST_POLICY);
  }

  // ------------------------------------------------------------- análise

  async analyze(root = ""): Promise<RepoAnalysis> {
    return this.analyzer.analyze(root);
  }

  // -------------------------------------------------------------- plano

  /** Plano heurístico + (opcional) refinamento por IA. */
  async plan(goal: string, analysis: RepoAnalysis): Promise<DevPlan> {
    const steps: PlanStep[] = [];
    const push = (kind: PlanStep["kind"], title: string, detail?: string, paths?: string[]) => {
      stepCounter += 1;
      steps.push({ id: `step-${stepCounter}`, kind, title, detail, paths, status: "pending" });
    };

    push("analyze", "Analisar estrutura do repositório", `${analysis.totalFiles} arquivos, ${analysis.languages.length} linguagem(ns).`);
    push("read", "Ler arquivos relevantes", undefined, analysis.entryPoints.slice(0, 10));

    if (analysis.secretFindings.length > 0) {
      push("ask", "Revisar possíveis segredos expostos", `${analysis.secretFindings.length} ocorrência(s) detectada(s). Nada será enviado ao GitHub.`);
    }

    push("edit", "Implementar alteração", goal);

    if (analysis.testCommands.length > 0 || analysis.buildCommands.length > 0) {
      push("test", "Executar testes autorizados", [...analysis.testCommands, ...analysis.buildCommands].join(" · "));
      push("fix", "Corrigir erros encontrados e repetir testes");
    } else {
      push("ask", "Nenhum comando de teste detectado; definir testes");
    }

    push("report", "Gerar relatório final");

    const heuristic: DevPlan = {
      goal,
      summary: `Plano para: ${goal}. Baseado na análise real de ${analysis.totalFiles} arquivo(s).`,
      steps,
      createdAt: Date.now(),
      aiGenerated: false,
      risks: buildRisks(analysis)
    };

    if (!this.options.assistant) return heuristic;

    try {
      const refined = await this.refinePlanWithAi(goal, analysis, heuristic);
      return refined ?? heuristic;
    } catch {
      return heuristic; // IA falhou: plano heurístico, nunca inventado.
    }
  }

  // ------------------------------------------------------------ execução

  async run(goal: string, options: DevBrainOptions = {}): Promise<DevReport> {
    const startedAt = Date.now();
    const steps: ReportStep[] = [];
    const changes: FileChange[] = [];
    const testRuns: TestRunSummary[] = [];
    const needsHuman: string[] = [];
    const notes: string[] = [];

    const mode = options.mode ?? this.options.mode ?? "apply";
    const authorizeTests = options.authorizeTests ?? this.options.authorizeTests ?? false;
    const maxIterations = options.maxIterations ?? this.options.maxIterations ?? 3;
    const cwd = options.cwd ?? this.options.cwd ?? this.fs.root;
    const memory = options.memory ?? this.options.memory;

    let analysis: RepoAnalysis | null = null;
    let plan: DevPlan | null = null;
    let iterations = 0;
    let status: DevReport["status"] = "done";

    const record = (phase: string, message: string, data?: Record<string, unknown>) => {
      steps.push({ at: Date.now(), phase, message, data });
    };

    this.control.start();

    try {
      // ---- FASE: analisar
      await this.control.gate();
      record("analyze", "Analisando estrutura do repositório...");
      analysis = await this.analyze();
      record("analyze", `Análise concluída: ${analysis.totalFiles} arquivo(s).`, {
        totalFiles: analysis.totalFiles,
        languages: analysis.languages.map(l => l.language),
        packageManager: analysis.packageManager
      });

      if (analysis.secretFindings.length > 0) {
        needsHuman.push(
          `Possíveis segredos detectados em ${analysis.secretFindings.length} local(is). Revise antes de commitar.`
        );
      }

      // ---- FASE: planejar
      await this.control.gate();
      plan = await this.plan(goal, analysis);
      record("plan", plan.summary, { aiGenerated: plan.aiGenerated, steps: plan.steps.length });

      // ---- FASE: executar + corrigir + repetir
      const commands = [
        ...(analysis.testCommands ?? []),
        ...(options.extraTestCommands ?? this.options.extraTestCommands ?? [])
      ];

      const hasTests = commands.length > 0;
      if (!hasTests) {
        notes.push("Nenhum comando de teste detectado no projeto. Nada foi executado.");
      }

      if (hasTests && !authorizeTests) {
        notes.push("Testes detectados mas NÃO executados: autorização explícita ausente.");
        needsHuman.push("Autorizar a execução de testes/builds para validar as correções.");
      }

      let previousErrorSignature = "";

      for (iterations = 1; iterations <= maxIterations; iterations++) {
        await this.control.gate();

        if (!hasTests || !authorizeTests) {
          // Sem testes autorizados não há ciclo de verificação.
          break;
        }

        record("test", `Iteração ${iterations}: executando ${commands.length} comando(s) autorizado(s).`);

        const summary = await this.testRunner.runAll(
          commands.map((command, index) => ({
            id: `cmd-${index + 1}`,
            command,
            cwd,
            kind: "unknown" as const,
            reason: "Comando detectado no projeto.",
            source: "análise"
          })),
          { authorized: authorizeTests }
        );
        testRuns.push(summary);

        if (summary.status === "unavailable") {
          notes.push("Executor de comandos indisponível neste ambiente. Testes não executados.");
          needsHuman.push("Configurar um Nexora Dev Core local para executar testes.");
          break;
        }
        if (summary.status === "not-authorized") {
          notes.push("Comandos bloqueados pela política de autorização.");
          needsHuman.push("Revisar política de comandos permitidos.");
          break;
        }

        if (summary.failed === 0 && summary.passed > 0) {
          record("test", `Iteração ${iterations}: ${summary.passed}/${summary.total} teste(s) passaram.`);
          break;
        }

        // ---- FASE: analisar erros + corrigir
        const detected = collectErrors(summary);
        record("debug", `${detected.length} erro(s) detectado(s).`, { errors: detected.length });

        if (detected.length === 0) {
          record("test", "Falha sem erro identificável na saída.");
          needsHuman.push("Falha de teste sem diagnóstico automático; revisar saída.");
          break;
        }

        const signature = detected.map(e => `${e.kind}|${e.message}|${e.file ?? ""}`).sort().join("||");
        if (signature === previousErrorSignature) {
          record("fix", "Sem progresso: mesmos erros na iteração anterior. Parando.");
          notes.push("Ciclo interrompido: correções não reduziram os erros.");
          needsHuman.push("Revisão humana necessária; autocorreção não está convergindo.");
          break;
        }
        previousErrorSignature = signature;

        let appliedInIteration = 0;

        for (const error of detected.slice(0, 10)) {
          await this.control.gate();

          const proposal = await this.autoFix.proposeFix(error);
          record("fix", proposal.rationale, {
            applicable: proposal.applicable, source: proposal.source, path: proposal.path
          });

          if (!proposal.applicable) {
            const friendly = explainError(error);
            needsHuman.push(
              `Erro em ${proposal.path || "local desconhecido"}: ${error.message}. ${friendly.suggestion}`
            );
            continue;
          }

          if (mode === "propose") {
            record("fix", `Modo propose: diff gerado para ${proposal.path}, não aplicado.`);
            changes.push({
              id: `proposal-${proposal.id}`,
              kind: "update", path: proposal.path,
              before: proposal.before, after: proposal.after, diff: proposal.diff,
              at: Date.now(), author: "agent", message: proposal.rationale
            });
            continue;
          }

          const ok = await this.autoFix.applyFix(proposal, { authorized: true });
          if (ok) {
            appliedInIteration++;
            changes.push({
              id: proposal.id, kind: "update", path: proposal.path,
              before: proposal.before, after: proposal.after, diff: proposal.diff,
              at: Date.now(), author: "agent", message: proposal.rationale
            });
          }
        }

        if (mode === "dry-run" || mode === "propose") break;
        if (appliedInIteration === 0) {
          const friendlySummaries = detected
            .slice(0, 5)
            .map(e => explainError(e).suggestion)
            .join(" ");
          notes.push(`Nenhuma correção automática segura foi aplicada. ${friendlySummaries}`.trim());
          break;
        }
      }

      // ---- memória
      if (memory) {
        await memory.remember("report", `Objetivo: ${goal}. Status: ${status}.`, {
          tags: ["dev-brain"], data: { changes: changes.length }
        }).catch(() => undefined);
      }

      status = deriveStatus({ testRuns, needsHuman, authorizeTests, hasTests, mode });
    } catch (error) {
      if (error instanceof AgentStoppedError) {
        status = "stopped";
        record("control", "Execução interrompida pelo usuário.");
      } else {
        status = "failed";
        record("error", error instanceof Error ? error.message : "Falha desconhecida.");
        notes.push(error instanceof Error ? error.message : "Falha desconhecida.");
      }
    } finally {
      this.control.set(status === "stopped" ? "stopped" : status === "failed" ? "error" : "done");
    }

    const finishedAt = Date.now();

    return {
      goal,
      status,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      aiAssisted: Boolean(this.options.assistant ?? options.assistant),
      analysis,
      plan,
      steps,
      changes,
      tests: testRuns,
      iterations,
      needsHuman: [...new Set(needsHuman)],
      notes,
      githubPushed: false
    };
  }

  /** Aplica uma lista de alterações manuais. */
  async applyChanges(changes: Array<Parameters<CodeWriter["apply"]>[0][number]>): Promise<FileChange[]> {
    return this.writer.apply(changes, { author: "agent" });
  }

  writerInstance(): CodeWriter { return this.writer; }

  // ------------------------------------------------------------------ IA

  private async refinePlanWithAi(goal: string, analysis: RepoAnalysis, base: DevPlan): Promise<DevPlan | null> {
    const assistant = this.options.assistant;
    if (!assistant) return null;

    const prompt = [
      "Refine este plano de desenvolvimento. Responda APENAS com JSON:",
      `{"summary":"...","steps":[{"kind":"analyze|read|edit|create|delete|test|fix|build|report|ask","title":"...","detail":"..."}],"risks":["..."]}`,
      `Objetivo: ${goal}`,
      `Repositório: ${analysis.totalFiles} arquivos; linguagens: ${analysis.languages.map(l => l.language).join(", ")}`,
      `Scripts: ${JSON.stringify(analysis.scripts)}`,
      `Plano base: ${JSON.stringify(base.steps.map(s => ({ kind: s.kind, title: s.title })))}`
    ].join("\n");

    const raw = await assistant.proposeFix(prompt, "Retorne apenas JSON.");
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end <= start) return null;

    const parsed = JSON.parse(raw.slice(start, end + 1)) as {
      summary?: string; risks?: string[];
      steps?: Array<{ kind?: string; title?: string; detail?: string }>;
    };

    const kinds = new Set(["analyze", "read", "edit", "create", "delete", "test", "fix", "build", "report", "ask"]);
    const steps: PlanStep[] = (parsed.steps ?? [])
      .filter(s => typeof s.title === "string" && s.title.length > 0)
      .map((s, index) => ({
        id: `ai-step-${index + 1}`,
        kind: (kinds.has(s.kind ?? "") ? s.kind : "edit") as PlanStep["kind"],
        title: s.title!.slice(0, 200),
        detail: typeof s.detail === "string" ? s.detail.slice(0, 500) : undefined,
        status: "pending"
      }));

    if (steps.length === 0) return null;

    return {
      goal,
      summary: typeof parsed.summary === "string" ? parsed.summary.slice(0, 500) : base.summary,
      steps,
      createdAt: Date.now(),
      aiGenerated: true,
      risks: Array.isArray(parsed.risks) ? parsed.risks.filter(r => typeof r === "string").slice(0, 10) : base.risks
    };
  }
}

// ------------------------------------------------------------------ helpers

function collectErrors(summary: TestRunSummary): DetectedError[] {
  const all: DetectedError[] = [];
  for (const result of summary.results) {
    all.push(...result.errors.filter(e => e.severity === "error"));
  }
  // Erros de severidade error + falhas sem diagnóstico.
  const failedWithoutDiagnostics = summary.results.filter(r =>
    r.result.status === "failed" && r.errors.filter(e => e.severity === "error").length === 0
  );
  if (failedWithoutDiagnostics.length > 0 && all.length === 0) {
    for (const result of failedWithoutDiagnostics) {
      all.push({
        kind: "test", severity: "error",
        message: `Comando falhou (exit ${result.result.exitCode ?? "?"}): ${result.plan.command}`,
        raw: `${result.result.stdout}\n${result.result.stderr}`.slice(-2000)
      });
    }
  }
  return all;
}

function deriveStatus(args: {
  testRuns: TestRunSummary[];
  needsHuman: string[];
  authorizeTests: boolean;
  hasTests: boolean;
  mode: ApplyMode;
}): DevReport["status"] {
  const last = args.testRuns[args.testRuns.length - 1];
  if (args.mode === "propose" || args.mode === "dry-run") return "partial";
  if (!args.hasTests) return args.needsHuman.length > 0 ? "partial" : "done";
  if (!args.authorizeTests) return "partial";
  if (!last) return "partial";
  if (last.status === "unavailable" || last.status === "not-authorized") return "blocked";
  if (last.failed > 0 || last.status === "failed") return "failed";
  if (args.needsHuman.length > 0) return "partial";
  return "done";
}

function buildRisks(analysis: RepoAnalysis): string[] {
  const risks: string[] = [];
  if (analysis.secretFindings.length > 0) risks.push("Possíveis segredos expostos no repositório.");
  if (!analysis.hasLockfile && analysis.packageManager === "npm") risks.push("Sem lockfile de dependências.");
  if (analysis.testCommands.length === 0) risks.push("Nenhum comando de teste detectado.");
  if (analysis.todoCount > 0) risks.push(`${analysis.todoCount} marcador(es) TODO/FIXME.`);
  if (analysis.totalFiles === 0) risks.push("Repositório vazio.");
  return risks;
}
