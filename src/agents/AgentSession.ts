// Sessão de um agente com ferramentas: máquina de estados independente de
// React/rede. O modelo propõe uma ferramenta; a sessão pausa em
// `awaiting_confirmation` até `confirm()` ou `reject()`; só então executa.

import {
  buildAgentPrompt,
  buildAgentSystemPrompt,
  describeToolCall,
  parseAgentAction,
  validateAgentToolCall,
  type AgentKind,
  type AgentToolCall,
  type AgentToolResult,
  type AgentTranscriptEntry
} from "./protocol.ts";

export type AgentSessionStatus =
  | "idle"
  | "thinking"
  | "awaiting_confirmation"
  | "running_tool"
  | "done"
  | "error";

export interface AgentSessionSnapshot {
  status: AgentSessionStatus;
  kind: AgentKind;
  goal: string;
  steps: number;
  maxSteps: number;
  entries: AgentTranscriptEntry[];
  pending: AgentToolCall | null;
  sources: string[];
  finalAnswer?: string;
  error?: string;
}

export interface AgentSessionDeps {
  ask(prompt: string, options: { systemPrompt: string; signal?: AbortSignal }): Promise<string>;
  executeTool(call: AgentToolCall): Promise<AgentToolResult>;
  onUpdate?(snapshot: AgentSessionSnapshot): void;
  /** Limite de passos de ferramenta (padrão 6). */
  maxSteps?: number;
}

const MAX_TOOL_OUTPUT_CHARS = 6000;

export function idleAgentSnapshot(kind: AgentKind, maxSteps = 6): AgentSessionSnapshot {
  return {
    status: "idle",
    kind,
    goal: "",
    steps: 0,
    maxSteps: Math.max(1, Math.min(12, Math.floor(maxSteps))),
    entries: [],
    pending: null,
    sources: []
  };
}

function abortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || /abort|cancelad/i.test(error.message));
}

export class NexoraAgentSession {
  readonly kind: AgentKind;
  private readonly deps: AgentSessionDeps;
  private snapshot: AgentSessionSnapshot;
  private runId = 0;
  private seq = 0;
  private controller: AbortController | null = null;
  private readonly maxSteps: number;

  constructor(kind: AgentKind, deps: AgentSessionDeps) {
    this.kind = kind;
    this.deps = deps;
    this.maxSteps = Math.max(1, Math.min(12, Math.floor(deps.maxSteps ?? 6)));
    this.snapshot = idleAgentSnapshot(kind, this.maxSteps);
  }

  getSnapshot(): AgentSessionSnapshot {
    return this.snapshot;
  }

  private emit(): void {
    this.deps.onUpdate?.(this.snapshot);
  }

  private entry(entry: Omit<AgentTranscriptEntry, "id">): AgentTranscriptEntry {
    this.seq += 1;
    return { id: `t${this.seq}`, ...entry };
  }

  async start(goal: string): Promise<void> {
    const clean = goal.trim();
    if (!clean) throw new Error("Descreva o objetivo do agente.");
    if (this.isBusy()) throw new Error("Já existe uma execução em andamento.");
    this.runId += 1;
    const runId = this.runId;
    this.controller = new AbortController();
    this.snapshot = {
      status: "thinking",
      kind: this.kind,
      goal: clean.slice(0, 2000),
      steps: 0,
      maxSteps: this.maxSteps,
      entries: [this.entry({ role: "user", text: clean.slice(0, 2000) })],
      pending: null,
      sources: []
    };
    this.emit();
    await this.next(runId);
  }

  /** Confirma a ferramenta pendente e continua o ciclo. */
  async confirm(): Promise<void> {
    const pending = this.snapshot.pending;
    if (this.snapshot.status !== "awaiting_confirmation" || !pending) return;
    const runId = this.runId;
    const entries = [
      ...this.snapshot.entries,
      this.entry({ role: "tool_call", text: describeToolCall(this.kind, pending), tool: pending.tool })
    ];
    this.snapshot = { ...this.snapshot, status: "running_tool", pending: null, entries };
    this.emit();

    let result: AgentToolResult;
    try {
      result = await this.deps.executeTool(pending);
    } catch (error) {
      result = {
        ok: false,
        summary: error instanceof Error ? error.message : "Falha ao executar a ferramenta.",
        output: ""
      };
    }
    if (runId !== this.runId) return;

    const output = (result.output ?? "").slice(0, MAX_TOOL_OUTPUT_CHARS);
    const sources = new Set(this.snapshot.sources);
    for (const source of result.sources ?? []) {
      if (/^https?:\/\//i.test(source)) sources.add(source);
    }
    const afterEntries = [
      ...this.snapshot.entries,
      this.entry({
        role: "tool_result",
        text: result.summary,
        ok: result.ok,
        ...(output ? { output } : {}),
        tool: pending.tool
      })
    ];
    this.snapshot = {
      ...this.snapshot,
      entries: afterEntries,
      sources: [...sources],
      steps: this.snapshot.steps + 1
    };
    this.emit();
    await this.next(runId);
  }

  /** Recusa a ferramenta pendente; o modelo é avisado e pode propor outra coisa. */
  async reject(): Promise<void> {
    const pending = this.snapshot.pending;
    if (this.snapshot.status !== "awaiting_confirmation" || !pending) return;
    const runId = this.runId;
    const entries = [
      ...this.snapshot.entries,
      this.entry({
        role: "tool_result",
        text: `Ação recusada pelo usuário: ${describeToolCall(this.kind, pending)}`,
        ok: false,
        output: "O usuário recusou esta ação. Não execute; proponha outra abordagem ou responda com o que já tem.",
        tool: pending.tool
      })
    ];
    this.snapshot = {
      ...this.snapshot,
      status: "thinking",
      pending: null,
      entries,
      steps: this.snapshot.steps + 1
    };
    this.emit();
    await this.next(runId);
  }

  /** Interrompe a execução atual; resultados atrasados do modelo são ignorados. */
  stop(): void {
    if (!this.isBusy()) return;
    this.runId += 1;
    this.controller?.abort();
    this.controller = null;
    const entries = [
      ...this.snapshot.entries,
      this.entry({ role: "system", text: "Execução interrompida pelo usuário." })
    ];
    this.snapshot = { ...this.snapshot, status: "done", pending: null, entries };
    this.emit();
  }

  isBusy(): boolean {
    return this.snapshot.status === "thinking"
      || this.snapshot.status === "awaiting_confirmation"
      || this.snapshot.status === "running_tool";
  }

  private async next(runId: number): Promise<void> {
    if (runId !== this.runId) return;
    const forceFinal = this.snapshot.steps >= this.maxSteps;
    const prompt = buildAgentPrompt(this.kind, this.snapshot.goal, this.snapshot.entries, {
      steps: this.snapshot.steps,
      maxSteps: this.maxSteps,
      forceFinal
    });
    const systemPrompt = buildAgentSystemPrompt(this.kind);
    this.snapshot = { ...this.snapshot, status: "thinking", pending: null };
    this.emit();

    let raw: string;
    try {
      raw = await this.deps.ask(prompt, { systemPrompt, signal: this.controller?.signal });
    } catch (error) {
      if (runId !== this.runId || abortError(error)) return;
      this.snapshot = {
        ...this.snapshot,
        status: "error",
        error: error instanceof Error ? error.message : "Falha ao consultar o modelo."
      };
      this.emit();
      return;
    }
    if (runId !== this.runId) return;

    const action = parseAgentAction(raw);
    if (action.kind === "final") {
      const entries = [
        ...this.snapshot.entries,
        this.entry({ role: "assistant", text: action.text })
      ];
      this.snapshot = {
        ...this.snapshot,
        status: "done",
        pending: null,
        entries,
        finalAnswer: action.text
      };
      this.emit();
      return;
    }

    if (action.kind === "invalid" || forceFinal) {
      if (forceFinal) {
        const entries = [
          ...this.snapshot.entries,
          this.entry({
            role: "system",
            text: "Limite de passos atingido antes de uma resposta final válida."
          })
        ];
        this.snapshot = {
          ...this.snapshot,
          status: "error",
          pending: null,
          entries,
          error: "O agente atingiu o limite de passos antes de concluir. Tente um objetivo mais específico."
        };
        this.emit();
        return;
      }
      const entries = [
        ...this.snapshot.entries,
        this.entry({
          role: "system",
          text: `Resposta fora do formato esperado: ${raw.trim().slice(0, 300)}. O agente deve responder somente JSON com "tool" ou "final".`
        })
      ];
      this.snapshot = {
        ...this.snapshot,
        pending: null,
        entries,
        steps: this.snapshot.steps + 1
      };
      this.emit();
      await this.next(runId);
      return;
    }

    const validation = validateAgentToolCall(this.kind, action);
    if (!validation.ok) {
      const entries = [
        ...this.snapshot.entries,
        this.entry({
          role: "system",
          text: `Chamada de ferramenta inválida: ${validation.error}`
        })
      ];
      this.snapshot = {
        ...this.snapshot,
        pending: null,
        entries,
        steps: this.snapshot.steps + 1
      };
      this.emit();
      await this.next(runId);
      return;
    }

    const call = validation.call;
    const entries = action.thought
      ? [...this.snapshot.entries, this.entry({ role: "assistant", text: action.thought })]
      : this.snapshot.entries;
    this.snapshot = {
      ...this.snapshot,
      status: "awaiting_confirmation",
      pending: call,
      entries
    };
    this.emit();
  }
}
