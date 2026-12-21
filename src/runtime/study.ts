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
}

export interface StudyRecord {
  at: number;
  index: number;
  file: string;
  task: string;
  ok: boolean;
  summary: string;
  steps: number;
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
    continuePrevious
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
    at: record.at
  });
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

export function saveStudyDataset(records: readonly StudyRecord[], storage?: MemoryStorage | null): void {
  const store = storageOrDefault(storage);
  if (!store) return;
  try {
    store.setItem(STUDY_DATASET_KEY, datasetJsonl(records.slice(-MAX_STUDY_RECORDS)));
  } catch { /* sem espaço */ }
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
