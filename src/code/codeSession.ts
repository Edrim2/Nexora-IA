/**
 * Sessão do modo Code da NEXORA.
 *
 * Vive fora do React (singleton, como o linuxVm) para a missão continuar
 * quando o usuário troca de aba. Persiste o estado em localStorage para
 * retomar depois de reabrir o app (uma execução não continua com o app
 * fechado - retoma do último passo salvo).
 *
 * Modo Code máximo: equipe completa, orçamento grande, verificação e revisão.
 */
import { generateWithAi, getAiCore, loadAiSettings } from "../ai/aiSettings.ts";
import { appFetch } from "../app/capacitorFetch.ts";
import { GitHubConnector } from "../devintelligence/GitHubConnector.ts";
import { LocalAgentBridgeRunner } from "../devintelligence/TestRunner.ts";
import { Verifier } from "../devintelligence/Verifier.ts";
import { planVerification } from "../devintelligence/verificationPlan.ts";
import { unifiedDiff } from "../devintelligence/diff.ts";
import type { MissionAction } from "../runtime/missionActions.ts";
import { runTeamMission, type TeamMissionEvent, type TeamTask, type TeamTaskOutcome } from "../runtime/teamMission.ts";
import { webProjectIssueLines } from "../devintelligence/webProjectChecks.ts";
import { createVmMissionTerminal } from "../runtime/vmMissionTerminal.ts";
import { importRepoToVm } from "../runtime/githubWorkspace.ts";
import { computeWorkspaceDiffs } from "../runtime/workspaceDiff.ts";
import { publishWorkspaceChanges } from "../runtime/publishWorkspace.ts";
import { buildRepoContext } from "../runtime/repoContext.ts";
import { addRepoMemory, loadRepoMemory, repoKey } from "../runtime/repoMemory.ts";
import { appendAudit } from "../runtime/auditLog.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { LinuxVmCommandRunner } from "../studio/linuxVmRunner.ts";

export const CODE_SESSION_KEY = "nexora.code.session.v1";
export const CODE_MAX_PRESET = {
  maxTasks: 12,
  maxStepsPerTask: 14,
  maxFixRounds: 4
} as const;

export type CodeStatus = "idle" | "running" | "awaiting-approval" | "paused" | "done" | "error";

export interface CodeLogEvent {
  at: number;
  type: string;
  text: string;
  taskId?: string;
}

export interface CodeChange {
  id: string;
  path: string;
  before: string | null;
  after: string;
  diff: string;
}

export interface CodeRepo {
  owner: string;
  repo: string;
  branch: string;
}

export interface CodeSessionState {
  id: string;
  status: CodeStatus;
  goal: string;
  pairMode: boolean;
  /** Permite a equipe delegar tarefas ao agente OpenCode. */
  delegateOpenCode: boolean;
  /** Modelo para planejar/revisar (vazio = padrão do provedor). */
  plannerModel: string;
  /** Modelo para escrever código (vazio = padrão do provedor). */
  coderModel: string;
  repo: CodeRepo | null;
  baseFiles: Record<string, string>;
  events: CodeLogEvent[];
  plan: TeamTask[];
  outcomes: TeamTaskOutcome[];
  summary: string;
  error: string;
  pending: CodeChange | null;
  diffs: Array<{ path: string; diff: string }>;
  verification: { ok: boolean; text: string } | null;
  publishMsg: string;
  startedAt: number;
  updatedAt: number;
}

const MAX_EVENTS = 150;
const MAX_DIFFS = 20;
const MAX_BASE_FILES_BYTES = 200_000;

function newId(): string {
  return `cs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function emptyState(): CodeSessionState {
  return {
    id: newId(),
    status: "idle",
    goal: "",
    pairMode: false,
    delegateOpenCode: false,
    plannerModel: "",
    coderModel: "",
    repo: null,
    baseFiles: {},
    events: [],
    plan: [],
    outcomes: [],
    summary: "",
    error: "",
    pending: null,
    diffs: [],
    verification: null,
    publishMsg: "",
    startedAt: 0,
    updatedAt: 0
  };
}

function storage(): Storage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

function sanitize(raw: unknown): CodeSessionState | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<CodeSessionState>;
  if (typeof value.id !== "string" || typeof value.goal !== "string") return null;

  const status: CodeStatus = ["idle", "running", "awaiting-approval", "paused", "done", "error"].includes(String(value.status))
    ? value.status as CodeStatus
    : "idle";

  const events = Array.isArray(value.events)
    ? value.events.filter((event): event is CodeLogEvent =>
        !!event && typeof event === "object" && typeof event.text === "string" && typeof event.type === "string")
        .slice(-MAX_EVENTS)
    : [];

  const repo = value.repo && typeof value.repo === "object" &&
    typeof (value.repo as CodeRepo).owner === "string" &&
    typeof (value.repo as CodeRepo).repo === "string"
    ? { owner: (value.repo as CodeRepo).owner, repo: (value.repo as CodeRepo).repo, branch: String((value.repo as CodeRepo).branch ?? "main") }
    : null;

  const baseFiles = value.baseFiles && typeof value.baseFiles === "object"
    ? Object.fromEntries(Object.entries(value.baseFiles).filter(([, content]) => typeof content === "string")) as Record<string, string>
    : {};

  return {
    ...emptyState(),
    ...value,
    status: status === "running" || status === "awaiting-approval" ? "paused" : status,
    repo,
    baseFiles,
    events,
    plan: Array.isArray(value.plan) ? value.plan : [],
    outcomes: Array.isArray(value.outcomes) ? value.outcomes : [],
    diffs: Array.isArray(value.diffs) ? value.diffs.slice(0, MAX_DIFFS) : [],
    pending: null,
    pairMode: value.pairMode === true,
    delegateOpenCode: value.delegateOpenCode === true,
    plannerModel: typeof value.plannerModel === "string" ? value.plannerModel : "",
    coderModel: typeof value.coderModel === "string" ? value.coderModel : ""
  };
}

class CodeSession {
  private state: CodeSessionState = emptyState();
  private listeners = new Set<(state: CodeSessionState) => void>();
  private approvalResolver: ((approved: boolean) => void) | null = null;
  private stopRequested = false;
  private loaded = false;

  constructor() {
    this.restore();
  }

  getState(): CodeSessionState {
    return this.state;
  }

  subscribe = (listener: (state: CodeSessionState) => void): (() => void) => {
    this.listeners.add(listener);
    listener(this.state);
    return () => { this.listeners.delete(listener); };
  };

  private emit(): void {
    this.state = { ...this.state, updatedAt: Date.now() };
    for (const listener of this.listeners) {
      try { listener(this.state); } catch { /* noop */ }
    }
    this.persist();
  }

  private patch(partial: Partial<CodeSessionState>): void {
    this.state = { ...this.state, ...partial };
    this.emit();
  }

  private log(type: string, text: string, taskId?: string): void {
    const event: CodeLogEvent = { at: Date.now(), type, text, taskId };
    this.patch({ events: [...this.state.events, event].slice(-MAX_EVENTS) });
  }

  // ------------------------------------------------------------- persistência

  private persist(): void {
    const store = storage();
    if (!store) return;

    try {
      const baseFilesBytes = JSON.stringify(this.state.baseFiles).length;
      const snapshot: CodeSessionState = {
        ...this.state,
        pending: null,
        baseFiles: baseFilesBytes <= MAX_BASE_FILES_BYTES ? this.state.baseFiles : {},
        events: this.state.events.slice(-MAX_EVENTS),
        diffs: this.state.diffs.slice(0, MAX_DIFFS)
      };
      store.setItem(CODE_SESSION_KEY, JSON.stringify(snapshot));
    } catch {
      try {
        const slim: CodeSessionState = {
          ...this.state,
          pending: null,
          baseFiles: {},
          events: this.state.events.slice(-40),
          diffs: this.state.diffs.slice(0, 5)
        };
        store.setItem(CODE_SESSION_KEY, JSON.stringify(slim));
      } catch { /* sem espaço: segue em memória */ }
    }
  }

  private restore(): void {
    if (this.loaded) return;
    this.loaded = true;
    const store = storage();
    if (!store) return;
    try {
      const raw = store.getItem(CODE_SESSION_KEY);
      if (!raw) return;
      const parsed = sanitize(JSON.parse(raw));
      if (parsed) {
        this.state = parsed;
        if (parsed.events.length > 0) {
          this.state.events = [...parsed.events, {
            at: Date.now(),
            type: "task",
            text: "Sessão anterior carregada. Use Continuar para retomar do último passo salvo."
          }];
        }
      }
    } catch {
      try { store.removeItem(CODE_SESSION_KEY); } catch { /* noop */ }
    }
  }

  reset(): void {
    this.stopRequested = true;
    this.approvalResolver?.(false);
    this.approvalResolver = null;
    this.state = {
      ...emptyState(),
      repo: this.state.repo,
      baseFiles: this.state.baseFiles,
      pairMode: this.state.pairMode
    };
    this.emit();
  }

  // ------------------------------------------------------------- configuração

  setGoal(goal: string): void {
    this.patch({ goal });
  }

  setPairMode(pairMode: boolean): void {
    this.patch({ pairMode });
  }

  setDelegateOpenCode(delegateOpenCode: boolean): void {
    this.patch({ delegateOpenCode });
  }

  setRoleModels(patch: { plannerModel?: string; coderModel?: string }): void {
    this.patch(patch);
  }

  setRepo(repo: CodeRepo | null, baseFiles: Record<string, string>): void {
    this.patch({ repo, baseFiles, diffs: [], verification: null, summary: "", error: "" });
  }

  async importRepo(url: string): Promise<string> {
    const match = url.trim().match(/github\.com\/([^/]+)\/([^/#?]+)/i)
      ?? url.trim().match(/^([^/\s]+)\/([^/\s]+)$/);
    if (!match) throw new Error("Use owner/repo ou URL do GitHub.");

    const owner = match[1];
    const repo = match[2].replace(/\.git$/i, "");
    this.log("task", `Importando ${owner}/${repo}...`);

    const { files, branch } = await importRepoToVm(owner, repo, loadAiSettings().githubToken);
    this.setRepo({ owner, repo, branch }, files);
    this.log("result", `${owner}/${repo} importado: ${Object.keys(files).length} arquivo(s) · branch ${branch}.`);
    appendAudit({ kind: "github-import", detail: `${owner}/${repo} (modo Code)` });
    return `${owner}/${repo} · ${Object.keys(files).length} arquivo(s)`;
  }

  // ------------------------------------------------------------------ missão

  /** Await de aprovação no modo Pair. */
  private requestApproval(change: { action: MissionAction; before: string | null; after: string }): Promise<boolean> {
    const path = change.action.tool === "write" || change.action.tool === "edit"
      ? change.action.path
      : "";
    const pending: CodeChange = {
      id: `ch${Date.now().toString(36)}`,
      path,
      before: change.before,
      after: change.after,
      diff: unifiedDiff(change.before ?? "", change.after, {
        fromFile: `a/${path}`,
        toFile: `b/${path}`
      })
    };

    this.patch({ status: "awaiting-approval", pending });
    return new Promise<boolean>(resolve => {
      this.approvalResolver = (approved: boolean) => {
        this.approvalResolver = null;
        this.patch({ status: "running", pending: null });
        resolve(approved);
      };
    });
  }

  resolveApproval(approved: boolean): void {
    this.approvalResolver?.(approved);
  }

  async run(objective?: string): Promise<void> {
    if (this.state.status === "running" || this.state.status === "awaiting-approval") return;

    const goal = (objective ?? this.state.goal).trim();
    if (!goal) throw new Error("Descreva o objetivo da sessão.");

    this.stopRequested = false;
    this.patch({
      goal,
      status: "running",
      error: "",
      summary: "",
      outcomes: [],
      plan: [],
      diffs: [],
      publishMsg: "",
      startedAt: Date.now(),
      events: []
    });
    this.log("plan", "Sessão Code máximo iniciada.");

    const baseFiles = this.state.baseFiles;
    try {
      await linuxVm.boot();
      if (Object.keys(baseFiles).length > 0) await linuxVm.pushProjectToVm(baseFiles);

      const repoId = this.state.repo ? repoKey(this.state.repo.owner, this.state.repo.repo) : "";
      const memory = repoId ? loadRepoMemory(repoId) : [];
      const context = [
        Object.keys(baseFiles).length > 0 ? buildRepoContext(baseFiles, goal).text : "",
        memory.length > 0
          ? `Memória de missões anteriores:\n${memory.map(entry => `- ${entry.goal}: ${entry.summary}`).join("\n")}`
          : ""
      ].filter(Boolean).join("\n\n");

      // Delegação ao OpenCode: só quando habilitada e o provedor está disponível.
      let delegate: ((task: TeamTask) => Promise<{ ok: boolean; summary: string }>) | undefined;
      if (this.state.delegateOpenCode) {
        try {
          const core = getAiCore();
          const engines = await core.listEngines();
          if (engines.some(engine => engine.id === "opencode" && engine.available)) {
            delegate = async (task: TeamTask) => {
              this.log("task", `Delegando ao OpenCode: ${task.title}`);
              const response = await core.generate(
                [
                  `Tarefa: ${task.title}`,
                  task.accept ? `Critério de aceite: ${task.accept}` : "",
                  task.files.length > 0 ? `Arquivos: ${task.files.join(", ")}` : "",
                  "Execute a tarefa com suas ferramentas no seu workspace e devolva um resumo curto do que fez."
                ].filter(Boolean).join("\n"),
                { history: [], maxTokens: 1600 },
                "opencode"
              );
              return { ok: true, summary: response.text.slice(0, 800) };
            };
          } else {
            this.log("task", "OpenCode não está configurado; a equipe segue sozinha.");
          }
        } catch {
          this.log("task", "Não foi possível consultar o OpenCode; a equipe segue sozinha.");
        }
      }

      const result = await runTeamMission({
        goal,
        context,
        ...CODE_MAX_PRESET,
        delegate,
        planModel: this.state.plannerModel.trim() || undefined,
        coderModel: this.state.coderModel.trim() || undefined,
        reviewerModel: this.state.plannerModel.trim() || undefined,
        ai: {
          generate: async (prompt, options) => {
            const response = await generateWithAi(prompt, {
              maxTokens: options?.maxTokens ?? 1600,
              temperature: 0.2,
              systemPrompt: options?.systemPrompt,
              model: options?.model
            });
            return response.text;
          }
        },
        terminal: createVmMissionTerminal({
          importRepo: async (owner, repo) => {
            const imported = await importRepoToVm(owner, repo, loadAiSettings().githubToken);
            this.patch({
              repo: this.state.repo ?? { owner, repo, branch: imported.branch },
              baseFiles: Object.keys(this.state.baseFiles).length > 0 ? this.state.baseFiles : imported.files
            });
            return `Repositório ${owner}/${repo} importado para /workspace (branch ${imported.branch}).`;
          }
        }),
        files: {
          read: path => linuxVm.readWorkspaceFile(path),
          write: async (path, content) => { await linuxVm.writeWorkspaceFile(path, content); },
          list: () => Object.keys(this.state.baseFiles)
        },
        verify: () => this.verify(),
        shouldStop: () => this.stopRequested,
        approve: this.state.pairMode
          ? change => this.requestApproval(change)
          : undefined,
        onEvent: (event: TeamMissionEvent) => {
          if (this.stopRequested) return;
          this.log(event.type, event.text, event.taskId);
        }
      });

      this.patch({
        status: "done",
        plan: result.plan,
        outcomes: result.outcomes,
        summary: result.summary
      });

      if (repoId) addRepoMemory(repoId, { goal, summary: result.summary });
      appendAudit({ kind: result.ok ? "mission" : "error", detail: `Code máximo: ${goal.slice(0, 100)} → ${result.summary.slice(0, 120)}` });

      const latest = await linuxVm.pullFromVm();
      this.patch({ diffs: computeWorkspaceDiffs(baseFiles, latest, MAX_DIFFS) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.patch({ status: "error", error: message });
      appendAudit({ kind: "error", detail: `Code máximo: ${message}` });
    }
  }

  stop(): void {
    this.stopRequested = true;
    this.approvalResolver?.(false);
    if (this.state.status === "running" || this.state.status === "awaiting-approval") {
      this.patch({ status: "paused" });
      this.log("task", "Interrompido pelo usuário.");
    }
  }

  async verify(): Promise<{ ok: boolean; output: string }> {
    const current = await linuxVm.pullFromVm();
    // Gate determinístico para projetos web puros (HTML/CSS/JS), que não têm
    // package.json e antes passavam com "nenhuma verificação detectada".
    const webIssues = webProjectIssueLines(current, 12);
    const checks = planVerification(current);
    if (checks.length === 0) {
      const ok = webIssues.length === 0;
      const output = ok
        ? "Nenhuma checagem de build/teste detectada; análise web (referências e sintaxe JS) OK."
        : `A verificação automática encontrou problemas:\n${webIssues.join("\n")}`;
      this.patch({ verification: { ok, text: output } });
      this.log("verify", ok ? "Verificação web OK." : `Verificação web falhou: ${webIssues.length} problema(s).`, undefined);
      return { ok, output };
    }

    const remote = (loadAiSettings() && (storage()?.getItem("nexora.devcore.url") ?? "")).trim();
    const runner = remote
      ? new LocalAgentBridgeRunner(remote, undefined, appFetch)
      : new LinuxVmCommandRunner();
    const verifier = new Verifier(runner, {
      cwd: remote ? "." : "/workspace",
      authorized: true,
      timeoutMs: 300000
    });
    const summary = await verifier.verify(current, checks);
    let ok = summary.ok;
    let output = summary.text;
    if (webIssues.length > 0) {
      ok = false;
      output = `${summary.text}\n\nProblemas de arquivos web:\n${webIssues.join("\n")}`;
    }
    this.patch({ verification: { ok, text: output } });
    this.log("verify", ok ? "Verificação passou." : "Verificação falhou.", undefined);
    return { ok, output };
  }

  async publish(): Promise<string> {
    const repo = this.state.repo;
    if (!repo) throw new Error("Importe um repositório primeiro.");
    const token = loadAiSettings().githubToken;
    if (!token) throw new Error("Configure o token do GitHub em Configurações → IA.");

    this.patch({ publishMsg: "Enviando branch e commit..." });
    try {
      const connector = new GitHubConnector({ tokenProvider: () => token });
      const latest = await linuxVm.pullFromVm();
      const result = await publishWorkspaceChanges({
        connector,
        owner: repo.owner,
        repo: repo.repo,
        baseBranch: repo.branch,
        baseFiles: this.state.baseFiles,
        currentFiles: latest,
        message: `NEXORA Code: ${this.state.goal.slice(0, 60) || "alterações"}\\n\\n${this.state.summary}`.trim(),
        prTitle: `NEXORA Code: ${this.state.goal.slice(0, 70) || "alterações"}`,
        prBody: [
          "Alterações produzidas pela NEXORA no modo Code (equipe + verificação).",
          this.state.goal ? `Objetivo: ${this.state.goal}` : "",
          this.state.summary ? `Resumo: ${this.state.summary}` : ""
        ].filter(Boolean).join("\\n\\n")
      });

      const message = result.pullRequest
        ? `Pull Request #${result.pullRequest.number} aberto: ${result.pullRequest.htmlUrl}`
        : `Commit enviado na branch ${result.branch}, mas o PR não foi criado.`;
      this.patch({ publishMsg: message });
      appendAudit({ kind: "pull-request", detail: `${repo.owner}/${repo.repo} · ${result.changedFiles} arquivo(s) · ${result.branch}` });
      return message;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.patch({ publishMsg: message });
      throw error;
    }
  }

  /** Continua a sessão anterior com o contexto dos últimos eventos. */
  async resume(): Promise<void> {
    const last = this.state.events.filter(event => event.type !== "task" || !event.text.includes("Sessão anterior")).slice(-12);
    const objective = [
      this.state.goal,
      "",
      "Continue a sessão anterior de onde parou.",
      this.state.summary ? `Resumo anterior: ${this.state.summary}` : "",
      last.length > 0 ? `Últimos eventos:\n${last.map(event => `- ${event.type}: ${event.text.slice(0, 300)}`).join("\n")}` : ""
    ].filter(Boolean).join("\n");
    await this.run(objective);
  }
}

export const codeSession = new CodeSession();
