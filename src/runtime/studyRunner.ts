/**
 * Executor do modo estudo: escolhe arquivos, pede tarefas à IA, roda e registra.
 * As dependências são injetadas (IA, workspace, missão) para ser testável.
 */
import type { StudyRecord, StudyState } from "./study.ts";

export interface StudyDeps {
  listFiles: () => string[];
  readFile: (path: string) => Promise<string>;
  /** Gera uma tarefa curta e verificável a partir do arquivo (evitando repetir as anteriores). */
  generateTask: (file: string, content: string, previousTasks: readonly string[]) => Promise<string>;
  /** Executa a tarefa no workspace real. */
  runTask: (task: string, file: string) => Promise<{
    ok: boolean;
    summary: string;
    steps: number;
    evidence?: string;
    verification?: string;
  }>;
  now?: () => number;
  onEvent?: (event: { type: "task" | "result" | "error" | "done"; text: string }) => void;
  checkpoint?: (state: StudyState) => void;
  shouldStop?: () => boolean;
}

export interface StudyOptions {
  state: StudyState;
  deps: StudyDeps;
}

const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|kt|java|css|html|json|md)$/i;
const MAX_CONSECUTIVE_FAILURES = 3;
const MAX_CONTENT = 8000;

export async function runStudy(options: StudyOptions): Promise<StudyState> {
  const now = options.deps.now ?? (() => Date.now());
  let state: StudyState = { ...options.state, status: "running", error: "" };
  let consecutiveFailures = 0;
  let cursor = 0;
  let rounds = 0;
  let emptyRounds = 0;
  let recordsAtPassStart = state.records.length;

  // Código primeiro, documentação por último.
  const priority = (path: string) => /\.(md|txt)$/i.test(path) ? 2 : /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|kt|java)$/i.test(path) ? 0 : 1;
  const files = options.deps.listFiles()
    .filter(path => CODE_FILE.test(path))
    .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));

  while (state.records.length < state.maxTasks && now() < state.deadline) {
    if (options.deps.shouldStop?.()) {
      state = { ...state, status: "stopped" };
      break;
    }

    // Próximo arquivo ainda não estudado (roda em círculo).
    let file = "";
    for (let offset = 0; offset < files.length; offset++) {
      const candidate = files[(cursor + offset) % files.length];
      if (!state.studiedFiles.includes(candidate)) {
        file = candidate;
        cursor = (cursor + offset + 1) % files.length;
        break;
      }
    }
    if (!file) {
      const gained = state.records.length - recordsAtPassStart;
      emptyRounds = gained === 0 ? emptyRounds + 1 : 0;
      recordsAtPassStart = state.records.length;

      // Repositório pequeno: recomeça a lista para continuar estudando
      // (com tarefas novas), até o limite de rodadas.
      if (files.length > 0 && emptyRounds < 2 && state.records.length < state.maxTasks) {
        rounds++;
        state = { ...state, studiedFiles: [] };
        options.deps.onEvent?.({ type: "task", text: `Rodada ${rounds + 1}: revisitando os arquivos com novas tarefas.` });
        continue;
      }

      state = {
        ...state,
        status: emptyRounds >= 2 ? "stopped" : "done",
        error: emptyRounds >= 2 ? "Duas rodadas seguidas sem progresso; parando." : state.error
      };
      break;
    }

    const index = state.records.length + 1;
    try {
      const content = await options.deps.readFile(file);
      const previousTasks = state.records.slice(-20).map(record => record.task);
      const task = (await options.deps.generateTask(file, content.slice(0, MAX_CONTENT), previousTasks)).trim();
      const repeated = previousTasks.some(previous => previous.trim().toLowerCase() === task.toLowerCase());

      if (task && repeated) {
        state = { ...state, studiedFiles: [...state.studiedFiles, file] };
        options.deps.onEvent?.({ type: "error", text: `#${index} ${file}: tarefa repetida ("${task.slice(0, 80)}"); pulando.` });
        options.deps.checkpoint?.(state);
        continue;
      }

      if (!task) {
        state = { ...state, studiedFiles: [...state.studiedFiles, file] };
        options.deps.onEvent?.({ type: "error", text: `#${index} ${file}: a IA não gerou tarefa; pulando.` });
        options.deps.checkpoint?.(state);
        continue;
      }

      options.deps.onEvent?.({ type: "task", text: `#${index} ${file}: ${task.slice(0, 160)}` });
      const result = await options.deps.runTask(task, file);

      const record: StudyRecord = {
        at: now(),
        index,
        file,
        task,
        ok: result.ok,
        summary: result.summary.slice(0, 500),
        steps: Math.max(0, Math.floor(result.steps)),
        evidence: (result.evidence ?? "").slice(0, 2000),
        verification: (result.verification ?? "").slice(0, 2000)
      };
      state = {
        ...state,
        records: [...state.records, record],
        studiedFiles: [...state.studiedFiles, file]
      };
      options.deps.onEvent?.({
        type: "result",
        text: `#${index} ${result.ok ? "ok" : "falhou"}: ${record.summary}`
      });
      consecutiveFailures = result.ok ? 0 : consecutiveFailures + 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state = { ...state, studiedFiles: [...state.studiedFiles, file] };
      options.deps.onEvent?.({ type: "error", text: `#${index} ${file}: ${message}` });
      consecutiveFailures++;
    }

    options.deps.checkpoint?.(state);

    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      state = { ...state, status: "stopped", error: `${MAX_CONSECUTIVE_FAILURES} falhas seguidas; parando para não gastar à toa.` };
      break;
    }
  }

  if (state.status === "running") state = { ...state, status: "done" };
  options.deps.onEvent?.({ type: "done", text: `Estudo encerrado: ${state.records.length} tarefa(s).` });
  options.deps.checkpoint?.(state);
  return state;
}
