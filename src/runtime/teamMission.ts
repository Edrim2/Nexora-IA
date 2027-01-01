/**
 * Equipe NEXORA (Fase 1) — orquestrador com papéis sequenciais.
 *
 * O orquestrador usa a IA para planejar e o código para validar, agendar,
 * executar e verificar cada tarefa. Cada "funcionário" é uma chamada separada
 * do modelo com papel, contexto e ferramentas próprios.
 *
 * Regras: nada de plano inválido executando às cegas, nada de "done" sem
 * evidência, orçamento de tarefas e rodadas de correção.
 */
import { unifiedDiff } from "../devintelligence/diff.ts";
import { formatCompletenessChecklist } from "../devintelligence/completenessChecklist.ts";
import type { MissionTerminal } from "./MissionRunner.ts";
import { applyDiff, applyEdit, parseMissionActions, type MissionAction } from "./missionActions.ts";
import { parseDeliveryReview } from "./deliveryReview.ts";

export type TeamRole = "coder" | "tester" | "reviewer" | "opencode";

export interface TeamTask {
  id: string;
  role: TeamRole;
  title: string;
  files: string[];
  dependsOn: string[];
  accept: string;
}

export interface TeamAi {
  generate(
    prompt: string,
    options?: { systemPrompt?: string; maxTokens?: number; model?: string }
  ): Promise<string>;
}

export interface TeamFileWorkspace {
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  list(): string[];
}

export interface TeamMissionEvent {
  type: "plan" | "task" | "action" | "result" | "verify" | "review" | "done" | "error";
  text: string;
  taskId?: string;
}

export interface TeamMissionOptions {
  goal: string;
  ai: TeamAi;
  terminal: MissionTerminal;
  files: TeamFileWorkspace;
  /** Contexto inicial (árvore do repo, memória...). */
  context?: string;
  /** Verificação real (testes/build). Sem ela, tarefas de teste são marcadas como não executadas. */
  verify?: () => Promise<{ ok: boolean; output: string }>;
  /** Executa uma tarefa no agente OpenCode (quando o plano pedir o papel `opencode`). */
  delegate?: (task: TeamTask) => Promise<{ ok: boolean; summary: string }>;
  /**
   * Portão de aprovação antes de escrever/editar um arquivo.
   * Devolve `true` para aplicar. Sem ele, aplica direto (modo automático).
   */
  approve?: (change: {
    action: MissionAction;
    before: string | null;
    after: string;
  }) => Promise<boolean>;
  onEvent?: (event: TeamMissionEvent) => void;
  /** Interrompe a missão entre passos. */
  shouldStop?: () => boolean;
  maxTasks?: number;
  maxStepsPerTask?: number;
  maxFixRounds?: number;
  planModel?: string;
  coderModel?: string;
  reviewerModel?: string;
}

export interface TeamTaskOutcome {
  task: TeamTask;
  status: "done" | "failed" | "blocked" | "skipped";
  summary: string;
}

export interface TeamMissionResult {
  ok: boolean;
  plan: TeamTask[];
  outcomes: TeamTaskOutcome[];
  summary: string;
}

const MAX_PLAN_TASKS = 8;

function uniqueTaskId(tasks: readonly TeamTask[], base: string): string {
  const ids = new Set(tasks.map(task => task.id));
  if (!ids.has(base)) return base;
  let index = 2;
  while (ids.has(`${base}${index}`)) index++;
  return `${base}${index}`;
}

/**
 * Completa o plano para não terminar sem revisão e, se houver verificador,
 * sem testar. Tarefas adicionadas pelo app, não pela IA.
 */
export function withQualityTasks(tasks: readonly TeamTask[], hasVerify: boolean): TeamTask[] {
  const next = [...tasks];
  const coderTasks = next.filter(task => task.role === "coder");
  if (coderTasks.length === 0) return next;
  const lastCoder = coderTasks[coderTasks.length - 1];

  if (hasVerify && !next.some(task => task.role === "tester")) {
    next.push({
      id: uniqueTaskId(next, "test-auto"),
      role: "tester",
      title: "Verificação automática",
      files: [],
      dependsOn: [lastCoder.id],
      accept: "A verificação deve passar."
    });
  }

  if (!next.some(task => task.role === "reviewer")) {
    const last = next[next.length - 1];
    next.push({
      id: uniqueTaskId(next, "review-auto"),
      role: "reviewer",
      title: "Revisão final automática",
      files: [],
      dependsOn: [last.id],
      accept: "Sem problemas reais no diff."
    });
  }

  return next;
}
const MAX_FILE_CONTEXT = 10000;
const MAX_TRANSCRIPT = 6000;
const MAX_DIFF = 20000;

// ------------------------------------------------------------------- plano

function isSafePath(path: string): boolean {
  const clean = path.trim();
  return clean.length > 0 &&
    clean.length <= 300 &&
    !clean.startsWith("/") &&
    !clean.includes("\\") &&
    clean.split("/").every(part => part !== "" && part !== ".." && part !== ".");
}

export function parseTeamPlan(text: string, maxTasks = MAX_PLAN_TASKS): TeamTask[] | null {
  const match = (text ?? "").match(/\{[\s\S]*\}/);
  if (!match) return null;

  let parsed: unknown;
  try { parsed = JSON.parse(match[0]); } catch { return null; }
  if (!parsed || typeof parsed !== "object") return null;

  const rawTasks = (parsed as { tasks?: unknown }).tasks;
  if (!Array.isArray(rawTasks) || rawTasks.length === 0) return null;

  const tasks: TeamTask[] = [];
  const ids = new Set<string>();

  for (const raw of rawTasks.slice(0, maxTasks)) {
    if (!raw || typeof raw !== "object") return null;
    const record = raw as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    const role = record.role;
    const title = typeof record.title === "string" ? record.title.trim() : "";

    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id) || ids.has(id)) return null;
    if (role !== "coder" && role !== "tester" && role !== "reviewer" && role !== "opencode") return null;
    if (!title || title.length > 200) return null;

    const files = Array.isArray(record.files)
      ? record.files.filter((file): file is string => typeof file === "string" && isSafePath(file))
      : [];
    const dependsOn = Array.isArray(record.dependsOn)
      ? record.dependsOn.filter((dep): dep is string => typeof dep === "string")
      : [];
    const accept = typeof record.accept === "string" ? record.accept.trim().slice(0, 500) : "";

    ids.add(id);
    tasks.push({ id, role, title, files, dependsOn, accept });
  }

  // Dependências existem e não há ciclo.
  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      if (!ids.has(dep) || dep === task.id) return null;
    }
  }
  if (hasCycle(tasks)) return null;

  return tasks;
}

function hasCycle(tasks: readonly TeamTask[]): boolean {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const visiting = new Set<string>();
  const done = new Set<string>();

  const visit = (id: string): boolean => {
    if (done.has(id)) return false;
    if (visiting.has(id)) return true;
    visiting.add(id);
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (visit(dep)) return true;
    }
    visiting.delete(id);
    done.add(id);
    return false;
  };

  return tasks.some(task => visit(task.id));
}

// ------------------------------------------------------------------ worker

interface WorkerResult {
  status: "done" | "blocked" | "limit";
  summary: string;
  actions: number;
}

interface WorkerContext {
  task: TeamTask;
  goal: string;
  plan: readonly TeamTask[];
  files: TeamFileWorkspace;
  terminal: MissionTerminal;
  ai: TeamAi;
  model?: string;
  maxSteps: number;
  onEvent: (event: TeamMissionEvent) => void;
  record: (action: MissionAction, result: string) => void;
  /** Antes/depois de write/edit, para o diff da revisão. */
  captureBefore?: (action: MissionAction) => Promise<void>;
  captureAfter?: (action: MissionAction) => Promise<void>;
  /** Portão de aprovação (modo Pair). */
  approve?: (change: { action: MissionAction; before: string | null; after: string }) => Promise<boolean>;
  shouldStop?: () => boolean;
}

const WORKER_PROTOCOL = [
  "Você trabalha em um workspace real e responde SOMENTE com ações em JSON, uma ou mais por resposta.",
  'Ferramentas: {"tool":"read","path":"..."} · {"tool":"write","path":"...","content":"..."} · {"tool":"append","path":"...","content":"continuação"} · {"tool":"edit","path":"...","search":"trecho único","replace":"novo"} · {"tool":"run","command":"..."} · {"tool":"done","summary":"..."} · {"tool":"blocked","reason":"..."}',
  "Arquivo grande: escreva a primeira parte com write e complete com append (sem repetir o que já foi enviado).",
  "Use caminhos relativos ao workspace. edit exige que o trecho exista uma única vez.",
  "Sempre leia o arquivo antes de editá-lo e inclua contexto suficiente para o trecho ser único.",
  'Exemplo: [{"tool":"read","path":"src/a.ts"},{"tool":"edit","path":"src/a.ts","search":"const a = 1","replace":"const a = 2"},{"tool":"done","summary":"ajustei a constante"}]',
  "Não use heredoc nem editores interativos.",
  "Entregue o comportamento COMPLETO do pedido, não apenas a interface ou o esqueleto: todas as regras, turnos, validações, estados de fim e reinício quando aplicáveis.",
  "Crie TODOS os arquivos referenciados (HTML, CSS e JS) e garanta que eles sejam carregados; código de jogo/app deve funcionar offline em HTML/CSS/JS puro.",
  "Nunca corte um arquivo no meio: numa ação write envie o conteúdo inteiro e sintaticamente válido. Se o arquivo for grande, escreva a base completa e use edit/patch para complementar.",
  "Antes de dar done, revise mentalmente a sintaxe e o fluxo; se houver node no terminal, rode `node --check arquivo.js` nos scripts criados e corrija o que falhar.",
  "Quando a tarefa estiver completa, responda com done e um resumo curto."
].join(" ");

async function workerPrompt(context: WorkerContext, transcript: string): Promise<string> {
  const parts: string[] = [
    `Papel: ${context.task.role}`,
    `Objetivo geral: ${context.goal}`,
    context.task.role === "coder" ? formatCompletenessChecklist(context.goal) : "",
    `Plano: ${context.plan.map(task => `${task.id} (${task.role}) ${task.title}`).join(" | ")}`,
    `Sua tarefa (${context.task.id}): ${context.task.title}`,
    context.task.accept ? `Critério de aceite: ${context.task.accept}` : "",
    context.task.files.length > 0 ? `Arquivos da tarefa: ${context.task.files.join(", ")}` : "",
    "Conteúdo atual dos arquivos da tarefa:"
  ].filter(Boolean);

  let budget = MAX_FILE_CONTEXT;
  const paths = context.task.files.length > 0 ? context.task.files : context.files.list().slice(0, 20);
  for (const path of paths) {
    if (budget <= 0) break;
    try {
      const content = await context.files.read(path);
      const snippet = content.slice(0, Math.max(0, budget));
      parts.push(`--- ${path} ---\n${snippet}${content.length > snippet.length ? "\n…(truncado)" : ""}`);
      budget -= snippet.length;
    } catch {
      parts.push(`--- ${path} --- (não existe ainda)`);
    }
  }

  if (transcript) parts.push(`Ações já executadas nesta tarefa:\n${transcript.slice(-MAX_TRANSCRIPT)}`);
  parts.push("Qual é a próxima ação? Responda só JSON.");
  return parts.join("\n\n");
}

async function runWorker(context: WorkerContext): Promise<WorkerResult> {
  let transcript = "";
  let actionsRun = 0;

  for (let step = 1; step <= context.maxSteps; step++) {
    if (context.shouldStop?.()) {
      return { status: "blocked", summary: "Interrompido pelo usuário.", actions: actionsRun };
    }
    const prompt = await workerPrompt(context, transcript);
    let answer = "";
    try {
      answer = await context.ai.generate(prompt, {
        systemPrompt: WORKER_PROTOCOL,
        // Arquivos completos (jogos/apps) precisam de mais saída do que o
        // antigo teto de 2500 tokens, que cortava o código no meio.
        maxTokens: 6000,
        model: context.model
      });
    } catch (error) {
      return { status: "blocked", summary: error instanceof Error ? error.message : String(error), actions: actionsRun };
    }

    const parsed = parseMissionActions(answer);
    if (parsed.errors.length > 0) {
      transcript += `\n[formato inválido] ${parsed.errors.slice(0, 4).join(" ")}`;
    }
    if (parsed.actions.length === 0) continue;

    for (const action of parsed.actions) {
      context.onEvent({ type: "action", taskId: context.task.id, text: describeAction(action) });

      if (action.tool === "done") {
        context.record(action, action.summary);
        return { status: "done", summary: action.summary || "Concluído.", actions: actionsRun };
      }
      if (action.tool === "blocked") {
        context.record(action, action.reason);
        return { status: "blocked", summary: action.reason, actions: actionsRun };
      }

      const changesFile = action.tool === "write" || action.tool === "append" || action.tool === "edit" || action.tool === "patch";
      if (changesFile) {
        await context.captureBefore?.(action);
        if (context.approve) {
          const preview = await previewChange(context, action);
          if (preview) {
            const allowed = await context.approve({ action, before: preview.before, after: preview.after });
            if (!allowed) {
              transcript += `\n$ ${describeAction(action)}\n[rejeitado pelo usuário]`;
              context.record(action, "rejeitado pelo usuário");
              continue;
            }
          }
        }
      }
      const result = await executeAction(context, action);
      if (changesFile) await context.captureAfter?.(action);
      actionsRun++;
      context.record(action, result);
      transcript += `\n$ ${describeAction(action)}\n${result.slice(0, 1500)}`;
    }
  }

  return { status: "limit", summary: `Limite de ${context.maxSteps} passos atingido.`, actions: actionsRun };
}

function describeAction(action: MissionAction): string {
  switch (action.tool) {
    case "run": return `run ${action.command}`;
    case "write": return `write ${action.path} (${action.content.length} chars)`;
    case "append": return `append ${action.path} (+${action.content.length} chars)`;
    case "edit": return `edit ${action.path}`;
    case "patch": return `patch ${action.path} (${action.hunks.length} hunk(s))`;
    case "read": return `read ${action.path}`;
    case "done": return `done ${action.summary}`;
    case "blocked": return `blocked ${action.reason}`;
  }
}

async function previewChange(
  context: WorkerContext,
  action: MissionAction
): Promise<{ before: string | null; after: string } | null> {
  if (action.tool === "write") {
    let before: string | null = null;
    try { before = await context.files.read(action.path); } catch { before = null; }
    return { before, after: action.content };
  }
  if (action.tool === "edit") {
    try {
      const before = await context.files.read(action.path);
      const edited = applyEdit(before, action.search, action.replace);
      return edited.ok ? { before, after: edited.content } : null;
    } catch {
      return null;
    }
  }
  if (action.tool === "patch") {
    try {
      const before = await context.files.read(action.path);
      const patched = applyDiff(before, action.hunks);
      return patched.ok ? { before, after: patched.content } : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function executeAction(context: WorkerContext, action: MissionAction): Promise<string> {
  try {
    if (action.tool === "run") {
      const output = await context.terminal.run(action.command, { timeoutMs: 120000 });
      return output || "(sem saída)";
    }
    if (action.tool === "read") {
      const content = await context.files.read(action.path);
      return content.slice(0, 8000) || "(arquivo vazio)";
    }
    if (action.tool === "write") {
      await context.files.write(action.path, action.content);
      return `arquivo escrito (${action.content.length} chars).`;
    }
    if (action.tool === "append") {
      const previous = await context.files.read(action.path).catch(() => "");
      await context.files.write(action.path, previous + action.content);
      return `conteúdo anexado (+${action.content.length} chars, total ${previous.length + action.content.length}).`;
    }
    if (action.tool === "edit") {
      const before = await context.files.read(action.path);
      const edited = applyEdit(before, action.search, action.replace);
      if (!edited.ok) return `[erro] ${edited.error}`;
      await context.files.write(action.path, edited.content);
      return "edição aplicada.";
    }
    if (action.tool === "patch") {
      const before = await context.files.read(action.path);
      const patched = applyDiff(before, action.hunks);
      if (!patched.ok) return `[erro] ${patched.error}`;
      await context.files.write(action.path, patched.content);
      return `patch aplicado (${action.hunks.length} hunk(s)).`;
    }
  } catch (error) {
    return `[erro] ${error instanceof Error ? error.message : String(error)}`;
  }
  return "";
}

// -------------------------------------------------------------- orquestrador

const PLAN_SYSTEM = [
  "Você é a NEXORA, engenheira de software, planejando uma missão.",
  "Responda SOMENTE com JSON válido no formato pedido, sem markdown.",
  `No máximo ${MAX_PLAN_TASKS} tarefas. Cada tarefa deve ser pequena, verificável e com arquivos claros.`,
  "Roles: coder (escreve código), tester (roda verificação), reviewer (revisa o diff).",
  "Se o app oferecer o papel opencode, ele delega a tarefa ao agente OpenCode (use para tarefas de código grandes e independentes de arquivo).",
  "Coloque no máximo um tester e coloque-o depois das tarefas de código.",
  "Cada tarefa precisa de um critério de aceite claro (accept) e arquivos que ela é dona (files) quando mexer em código."
].join(" ");

export async function runTeamMission(options: TeamMissionOptions): Promise<TeamMissionResult> {
  const emit = (event: TeamMissionEvent) => { try { options.onEvent?.(event); } catch { /* noop */ } };
  const maxTasks = Math.max(1, Math.min(options.maxTasks ?? 8, 12));
  const maxStepsPerTask = Math.max(2, Math.min(options.maxStepsPerTask ?? 8, 20));
  const maxFixRounds = Math.max(0, Math.min(options.maxFixRounds ?? 2, 4));

  const goal = options.goal.trim();
  if (!goal) return { ok: false, plan: [], outcomes: [], summary: "Objetivo vazio." };

  // 1. Plano
  const planPrompt = [
    `Objetivo: ${goal}`,
    options.context ? `Contexto do projeto:\n${options.context.slice(0, 12000)}` : "",
    "Arquivos: " + options.files.list().slice(0, 120).join(", "),
    'Responda: {"tasks":[{"id":"t1","role":"coder","title":"...","files":["..."],"dependsOn":[],"accept":"..."}]}'
  ].filter(Boolean).join("\n\n");

  let plan: TeamTask[] | null = null;
  for (let attempt = 0; attempt < 2 && !plan; attempt++) {
    try {
      const answer = await options.ai.generate(
        attempt === 0 ? planPrompt : `${planPrompt}\n\nO JSON anterior era inválido. Responda novamente só o JSON válido.`,
        { systemPrompt: PLAN_SYSTEM, maxTokens: 1200, model: options.planModel }
      );
      plan = parseTeamPlan(answer, maxTasks);
    } catch (error) {
      emit({ type: "error", text: `Plano falhou: ${error instanceof Error ? error.message : "erro"}` });
    }
  }

  if (!plan) {
    plan = [{ id: "t1", role: "coder", title: goal.slice(0, 120), files: [], dependsOn: [], accept: "Implementar o objetivo" }];
    if (options.verify) plan.push({ id: "t2", role: "tester", title: "Verificar", files: [], dependsOn: ["t1"], accept: "Verificação passar" });
    emit({ type: "plan", text: "Plano automático (a IA não devolveu um plano válido):\\n" + plan.map(t => `${t.id} ${t.title}`).join("\\n") });
  } else {
    emit({ type: "plan", text: plan.map(task => `${task.id} (${task.role}) ${task.title}`).join("\\n") });
  }

  // Garante revisão (e verificação, quando possível) mesmo se a IA omitir.
  const completedPlan = withQualityTasks(plan, Boolean(options.verify));
  if (completedPlan.length !== plan.length) {
    emit({
      type: "plan",
      text: "Tarefas automáticas adicionadas: " +
        completedPlan.slice(plan.length).map(task => `${task.id} (${task.role})`).join(", ")
    });
  }

  // 2. Execução
  const tasks = [...completedPlan];
  const outcomes = new Map<string, TeamTaskOutcome>();
  const completed = new Set<string>();
  const diffs = new Map<string, { before: string | null; after: string }>();
  let executions = 0;
  let fixRounds = 0;

  const runCoder = async (task: TeamTask): Promise<WorkerResult> => {
    const result = await runWorker({
      task,
      goal,
      plan: tasks,
      files: options.files,
      terminal: options.terminal,
      ai: options.ai,
      model: options.coderModel,
      maxSteps: maxStepsPerTask,
      approve: options.approve,
      shouldStop: options.shouldStop,
      onEvent: emit,
      captureBefore: async action => {
        if (action.tool !== "write" && action.tool !== "append" && action.tool !== "edit" && action.tool !== "patch") return;
        if (diffs.has(action.path)) return;
        let before: string | null = null;
        try { before = await options.files.read(action.path); } catch { before = null; }
        diffs.set(action.path, { before, after: before ?? "" });
      },
      captureAfter: async action => {
        if (action.tool !== "write" && action.tool !== "append" && action.tool !== "edit" && action.tool !== "patch") return;
        try {
          const after = await options.files.read(action.path);
          diffs.set(action.path, { before: diffs.get(action.path)?.before ?? null, after });
        } catch { /* noop */ }
      },
      record: (action, result) => {
        emit({ type: "result", taskId: task.id, text: `${describeAction(action)} → ${result.slice(0, 300)}` });
      }
    });
    return result;
  };

  while (executions < maxTasks) {
    if (options.shouldStop?.()) {
      emit({ type: "task", text: "Missão interrompida pelo usuário." });
      break;
    }
    const ready = tasks.filter(task => !outcomes.has(task.id) && task.dependsOn.every(dep => completed.has(dep)));
    if (ready.length === 0) break;
    const task = ready[0];
    executions++;

    emit({ type: "task", taskId: task.id, text: `Iniciando ${task.id}: ${task.title}` });

    if (task.role === "coder") {
      const result = await runCoder(task);
      const outcome: TeamTaskOutcome = {
        task,
        status: result.status === "done" ? "done" : result.status === "blocked" ? "blocked" : "failed",
        summary: result.summary
      };
      outcomes.set(task.id, outcome);
      if (outcome.status === "done") completed.add(task.id);
      emit({ type: "result", taskId: task.id, text: `${outcome.status}: ${outcome.summary}` });
    } else if (task.role === "opencode") {
      if (!options.delegate) {
        outcomes.set(task.id, { task, status: "failed", summary: "OpenCode não está habilitado nesta sessão." });
        emit({ type: "result", taskId: task.id, text: "falhou: OpenCode não habilitado." });
      } else {
        emit({ type: "task", taskId: task.id, text: `Delegando ao OpenCode: ${task.title}` });
        try {
          const result = await options.delegate(task);
          outcomes.set(task.id, { task, status: result.ok ? "done" : "failed", summary: result.summary });
          if (result.ok) completed.add(task.id);
          emit({ type: "result", taskId: task.id, text: `${result.ok ? "ok" : "falhou"}: ${result.summary.slice(0, 300)}` });
        } catch (error) {
          const message = error instanceof Error ? error.message : "erro";
          outcomes.set(task.id, { task, status: "failed", summary: message });
          emit({ type: "error", taskId: task.id, text: `OpenCode falhou: ${message}` });
        }
      }
    } else if (task.role === "tester") {
      if (!options.verify) {
        outcomes.set(task.id, { task, status: "skipped", summary: "Sem verificador configurado." });
        completed.add(task.id);
        emit({ type: "verify", taskId: task.id, text: "Pulado: sem verificador configurado." });
      } else {
        try {
          const result = await options.verify();
          outcomes.set(task.id, {
            task,
            status: result.ok ? "done" : "failed",
            summary: result.ok ? "Verificação passou." : "Verificação falhou."
          });
          if (result.ok) completed.add(task.id);
          emit({ type: "verify", taskId: task.id, text: (result.ok ? "OK: " : "FALHOU: ") + result.output.slice(-2500) });

          if (!result.ok && fixRounds < maxFixRounds) {
            fixRounds++;
            const fixTask: TeamTask = {
              id: `fix${fixRounds}`,
              role: "coder",
              title: `Corrigir falhas da verificação (rodada ${fixRounds})`,
              files: [],
              dependsOn: [],
              accept: "A verificação deve passar."
            };
            tasks.push(fixTask);
            tasks.push({
              id: `retest${fixRounds}`,
              role: "tester",
              title: `Verificar de novo (rodada ${fixRounds})`,
              files: [],
              dependsOn: [fixTask.id],
              accept: "Verificação passar."
            });
            emit({ type: "task", taskId: fixTask.id, text: `Nova tarefa de correção: ${fixTask.id}` });
          }
        } catch (error) {
          outcomes.set(task.id, { task, status: "failed", summary: error instanceof Error ? error.message : "erro" });
          emit({ type: "error", taskId: task.id, text: "Verificação falhou ao rodar." });
        }
      }
    } else {
      // reviewer: lê o diff e aponta problemas reais
      const diffText = [...diffs.entries()]
        .map(([path, change]) => unifiedDiff(change.before ?? "", change.after, { fromFile: `a/${path}`, toFile: `b/${path}` }))
        .join("\n")
        .slice(0, MAX_DIFF);

      if (!diffText.trim()) {
        outcomes.set(task.id, { task, status: "done", summary: "Nada para revisar." });
        completed.add(task.id);
        emit({ type: "review", taskId: task.id, text: "Nada para revisar." });
      } else {
        try {
          const reviewPrompt = [
            `Objetivo: ${goal}`,
            "",
            "Revise o diff abaixo contra o objetivo e o checklist de conclusão.",
            formatCompletenessChecklist(goal),
            "",
            "Procure especialmente: código pela metade, regras ou mecânicas do pedido ausentes",
            "(ex.: jogo sem regras de movimento/turno/vitória), funções usadas sem definição,",
            "arquivos referenciados que não existem, erros de sintaxe e fluxos que não funcionam.",
            "Não invente problema de estilo. Se a entrega estiver completa e correta, responda",
            "exatamente OK na primeira linha. Caso contrário, liste no máximo 5 problemas reais,",
            "um por linha, começando com '-' e citando o arquivo/trecho.",
            "",
            "Diff:",
            diffText
          ].join("\n");
          const review = await options.ai.generate(reviewPrompt, {
            systemPrompt: "Você é a NEXORA revisora de código. Seja objetiva e em português. Não invente problemas.",
            maxTokens: 1400,
            model: options.reviewerModel
          });
          const clean = review.trim();
          const approved = parseDeliveryReview(clean).ok;
          emit({ type: "review", taskId: task.id, text: clean.slice(0, 2500) });

          if (approved) {
            outcomes.set(task.id, { task, status: "done", summary: "Revisão aprovada." });
            completed.add(task.id);
          } else if (fixRounds < maxFixRounds) {
            // Revisão bloqueante: problemas viram tarefa de correção e a
            // entrega só é aceita depois de uma nova revisão aprovada.
            fixRounds++;
            outcomes.set(task.id, { task, status: "done", summary: `Revisão apontou problemas; correção agendada.` });
            completed.add(task.id);
            const fixTask: TeamTask = {
              id: `fix${fixRounds}`,
              role: "coder",
              title: `Corrigir revisão (rodada ${fixRounds})`,
              files: [...diffs.keys()].slice(0, 10),
              dependsOn: [],
              accept: clean.slice(0, 500)
            };
            tasks.push(fixTask);
            tasks.push({
              id: `re-review${fixRounds}`,
              role: "reviewer",
              title: `Revisar correção (rodada ${fixRounds})`,
              files: [],
              dependsOn: [fixTask.id],
              accept: "Retorno OK do revisor."
            });
            emit({ type: "task", taskId: fixTask.id, text: `Nova tarefa de correção: ${fixTask.id}` });
          } else {
            // Esgotou as rodadas de correção e o revisor segue reprovando.
            outcomes.set(task.id, {
              task,
              status: "failed",
              summary: `Revisão reprovada após ${maxFixRounds} correção(ões): ${clean.slice(0, 500)}`
            });
            emit({ type: "error", taskId: task.id, text: "A revisão reprovou a entrega mesmo após correções." });
          }
        } catch (error) {
          outcomes.set(task.id, { task, status: "failed", summary: error instanceof Error ? error.message : "erro" });
        }
      }
    }
  }

  const list = [...outcomes.values()];
  const failed = list.filter(outcome => outcome.status === "failed" || outcome.status === "blocked");
  const ok = failed.length === 0 && [...completed].length > 0;
  const summary = [
    `${list.filter(o => o.status === "done").length}/${list.length} tarefa(s) concluída(s)`,
    failed.length > 0 ? `${failed.length} com problema` : "",
    `· ${executions} execução(ões)`
  ].filter(Boolean).join(" ");

  emit({ type: "done", text: summary });
  return { ok, plan: tasks, outcomes: list, summary };
}
