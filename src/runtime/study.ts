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

// ------------------------------------------------------------ análise local

/** Lê um JSONL tolerante (ignora linhas inválidas). */
export function parseDatasetLines(jsonl: string): StudyRecord[] {
  const records: StudyRecord[] = [];
  for (const line of (jsonl ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<StudyRecord>;
      if (typeof parsed.file === "string" && typeof parsed.task === "string") {
        records.push({
          at: Number(parsed.at) || 0,
          index: Number(parsed.index) || records.length + 1,
          file: parsed.file,
          task: parsed.task,
          ok: parsed.ok === true,
          summary: typeof parsed.summary === "string" ? parsed.summary : "",
          steps: Number(parsed.steps) || 0,
          evidence: typeof parsed.evidence === "string" ? parsed.evidence : "",
          verification: typeof parsed.verification === "string" ? parsed.verification : ""
        });
      }
    } catch {
      // linha corrompida: ignora
    }
  }
  return records;
}

export function datasetSummary(jsonl: string): { total: number; ok: number; failed: number; rate: number } {
  const records = parseDatasetLines(jsonl);
  const total = records.length;
  const ok = records.filter(record => record.ok).length;
  return { total, ok, failed: total - ok, rate: total === 0 ? 0 : Math.round((ok / total) * 100) };
}

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Divide o dataset de forma determinística (mesmo seed = mesmo resultado). */
export function splitDataset(
  jsonl: string,
  options: { seed?: number; train?: number; val?: number } = {}
): { train: StudyRecord[]; val: StudyRecord[]; test: StudyRecord[] } {
  const seed = options.seed ?? 42;
  const trainRatio = options.train ?? 0.8;
  const valRatio = options.val ?? 0.1;
  if (trainRatio <= 0 || valRatio < 0 || trainRatio + valRatio >= 1) {
    throw new Error("Proporções inválidas: use train > 0 e train + val < 1.");
  }

  const records = parseDatasetLines(jsonl);
  const random = seededRandom(seed);
  const shuffled = [...records];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const total = shuffled.length;
  const valCount = total >= 3 ? Math.max(1, Math.floor(total * valRatio)) : total >= 2 ? 1 : 0;
  const testCount = total >= 10 ? Math.max(1, Math.floor(total * (1 - trainRatio - valRatio))) : 0;
  const trainCount = total - valCount - testCount;

  return {
    train: shuffled.slice(0, trainCount),
    val: shuffled.slice(trainCount, trainCount + valCount),
    test: shuffled.slice(trainCount + valCount)
  };
}
