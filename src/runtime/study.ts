/**
 * Modo estudo da NEXORA.
 *
 * Roda tarefas curtas derivadas dos arquivos de um repositório, verifica e
 * registra um dataset (tarefa → resultado). Não altera o modelo: produz
 * memória e material para avaliação/treino futuro.
 *
 * Núcleo puro (armazenamento injetável) e testável.
 */
import type { MemoryStorage } from "./repoMemory.ts";

export interface StudyCommand {
  repoRef: string;
  maxTasks: number;
  minutes: number;
  continuePrevious: boolean;
  /** Branch/tag a estudar (vazio = branch padrão). */
  branch?: string;
  /** Roda a verificação do projeto depois de cada tarefa. */
  verify: boolean;
}

export interface StudyRecord {
  at: number;
  index: number;
  file: string;
  task: string;
  ok: boolean;
  summary: string;
  steps: number;
  /** Evidências do que foi feito (comandos/saída), para o dataset. */
  evidence?: string;
  /** Resultado da verificação do projeto depois da tarefa. */
  verification?: string;
}

export interface StudyState {
  id: string;
  repo: string;
  startedAt: number;
  deadline: number;
  maxTasks: number;
  records: StudyRecord[];
  studiedFiles: string[];
  status: "idle" | "running" | "done" | "stopped" | "error";
  error: string;
}

export const STUDY_STATE_KEY = "nexora.study.state.v1";
export const STUDY_DATASET_KEY = "nexora.study.dataset.v1";
export const MAX_STUDY_RECORDS = 300;

const DEFAULT_TASKS = 10;
const DEFAULT_MINUTES = 60;
const MAX_TASKS = 60;

/** `/estudar owner/repo --tarefas 20 --orcamento 2h [--continuar]` */
export function parseStudyCommand(message: string): StudyCommand | null {
  const match = message.trim().match(/^\/estudar\s+([^\s]+)([\s\S]*)$/i);
  if (!match) return null;

  const repoRef = match[1].trim();
  if (!repoRef) return null;
  const rest = match[2] ?? "";

  const tasksMatch = rest.match(/--tarefas\s+(\d+)/i);
  const budgetMatch = rest.match(/--orcamento\s+(\d+)\s*(h|m|min|horas?|minutos?)?/i);
  const continuePrevious = /--continuar\b/i.test(rest);
  const branchMatch = rest.match(/--branch\s+([^\s]+)/i);
  const verify = /--verificar\b/i.test(rest);

  const maxTasks = Math.max(1, Math.min(MAX_TASKS, tasksMatch ? Number(tasksMatch[1]) : DEFAULT_TASKS));
  let minutes = DEFAULT_MINUTES;
  if (budgetMatch) {
    const value = Number(budgetMatch[1]);
    const unit = (budgetMatch[2] ?? "m").toLowerCase();
    minutes = unit.startsWith("h") ? value * 60 : value;
  }

  return {
    repoRef,
    maxTasks,
    minutes: Math.max(1, Math.min(12 * 60, minutes)),
    continuePrevious,
    branch: branchMatch ? branchMatch[1].trim() : undefined,
    verify
  };
}

export function newStudyState(input: { repo: string; maxTasks: number; deadline: number; now?: number }): StudyState {
  const now = input.now ?? Date.now();
  return {
    id: `st${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    repo: input.repo,
    startedAt: now,
    deadline: input.deadline,
    maxTasks: input.maxTasks,
    records: [],
    studiedFiles: [],
    status: "idle",
    error: ""
  };
}

export function recordToJsonl(record: StudyRecord): string {
  return JSON.stringify({
    file: record.file,
    task: record.task,
    ok: record.ok,
    summary: record.summary,
    steps: record.steps,
    evidence: record.evidence ?? "",
    verification: record.verification ?? "",
    at: record.at
  });
}

/** Chave estável para não duplicar registros ao acumular o dataset. */
function recordKey(record: Record<string, unknown>): string {
  return [record.file, record.task, record.at].map(value => String(value ?? "")).join("|");
}

/**
 * Junta o dataset existente com os novos registros (sem duplicar),
 * mantendo os mais recentes até `max`.
 */
export function mergeDataset(existingJsonl: string, records: readonly StudyRecord[], max = 1000): string {
  const byKey = new Map<string, string>();

  for (const line of (existingJsonl ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      byKey.set(recordKey(parsed), trimmed);
    } catch {
      // linha corrompida: ignora
    }
  }

  for (const record of records) {
    const line = recordToJsonl(record);
    byKey.set(recordKey(JSON.parse(line) as Record<string, unknown>), line);
  }

  return [...byKey.values()].slice(-max).join("\n") + (byKey.size > 0 ? "\n" : "");
}

export function datasetJsonl(records: readonly StudyRecord[]): string {
  return records.map(recordToJsonl).join("\n") + (records.length > 0 ? "\n" : "");
}

export interface StudySummary {
  tasks: number;
  ok: number;
  failed: number;
  rate: number;
  minutes: number;
  text: string;
}

export function summarizeStudy(state: StudyState, now = Date.now()): StudySummary {
  const tasks = state.records.length;
  const ok = state.records.filter(record => record.ok).length;
  const failed = tasks - ok;
  const rate = tasks === 0 ? 0 : Math.round((ok / tasks) * 100);
  const elapsedMs = Math.max(0, now - state.startedAt);
  const minutes = Math.round(elapsedMs / 60000);
  const elapsed = elapsedMs < 60000 ? `${Math.round(elapsedMs / 1000)} s` : `${minutes} min`;

  const statusLabel: Record<StudyState["status"], string> = {
    idle: "não iniciado",
    running: "em andamento",
    done: "concluído",
    stopped: "parado",
    error: "com erro"
  };

  const text = [
    `Estudo ${state.repo} · ${statusLabel[state.status]} · ${elapsed}`,
    `${tasks} tarefa(s): ${ok} ok, ${failed} falha(s) (${rate}% de sucesso)`,
    state.error ? `Erro: ${state.error}` : "",
    tasks > 0 ? `Dataset: ${tasks} registro(s) em JSONL.` : ""
  ].filter(Boolean).join("\n");

  return { tasks, ok, failed, rate, minutes, text };
}

function storageOrDefault(storage?: MemoryStorage | null): MemoryStorage | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadStudyState(storage?: MemoryStorage | null): StudyState | null {
  const store = storageOrDefault(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(STUDY_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StudyState;
    if (!parsed || typeof parsed !== "object" || typeof parsed.repo !== "string") return null;
    return {
      ...parsed,
      // Uma sessão que estava rodando quando o app morreu fica retomável.
      status: parsed.status === "running" ? "stopped" : parsed.status,
      records: Array.isArray(parsed.records) ? parsed.records.slice(-MAX_STUDY_RECORDS) : [],
      studiedFiles: Array.isArray(parsed.studiedFiles) ? parsed.studiedFiles : []
    };
  } catch {
    return null;
  }
}

export function saveStudyState(state: StudyState, storage?: MemoryStorage | null): void {
  const store = storageOrDefault(storage);
  if (!store) return;
  try {
    store.setItem(STUDY_STATE_KEY, JSON.stringify({
      ...state,
      records: state.records.slice(-MAX_STUDY_RECORDS)
    }));
  } catch {
    try {
      store.setItem(STUDY_STATE_KEY, JSON.stringify({ ...state, records: state.records.slice(-30) }));
    } catch { /* desiste */ }
  }
}

export function saveStudyDataset(jsonl: string, storage?: MemoryStorage | null): void {
  const store = storageOrDefault(storage);
  if (!store) return;
  const lines = (jsonl ?? "").trim().split("\n").filter(Boolean).slice(-MAX_STUDY_RECORDS);
  try {
    store.setItem(STUDY_DATASET_KEY, lines.length > 0 ? lines.join("\n") + "\n" : "");
  } catch {
    try { store.setItem(STUDY_DATASET_KEY, lines.slice(-100).join("\n") + "\n"); } catch { /* desiste */ }
  }
}

export function loadStudyDataset(storage?: MemoryStorage | null): string {
  const store = storageOrDefault(storage);
  if (!store) return "";
  try { return store.getItem(STUDY_DATASET_KEY) ?? ""; } catch { return ""; }
}

export function clearStudyState(storage?: MemoryStorage | null): void {
  const store = storageOrDefault(storage);
  try {
    store?.removeItem(STUDY_STATE_KEY);
    store?.removeItem(STUDY_DATASET_KEY);
  } catch { /* noop */ }
}
