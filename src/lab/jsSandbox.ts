/**
 * Sandbox de JavaScript do Laboratório.
 *
 * Roda o código em um Web Worker isolado (sem DOM, sem rede), com limite de
 * tempo e de saída. O worker é encerrado no fim ou no timeout.
 * Não é uma fronteira de segurança forte: é isolamento para rodar código do
 * próprio usuário sem travar ou derrubar a interface do app.
 */
export interface JsRunResult {
  ok: boolean;
  logs: string[];
  result: string;
  error: string;
  durationMs: number;
  timedOut: boolean;
}

const WORKER_PRELUDE = [
  'self.fetch = undefined;',
  'self.XMLHttpRequest = undefined;',
  'self.WebSocket = undefined;',
  'self.importScripts = undefined;',
  'const send = (type, payload) => self.postMessage({ type, ...payload });',
  'let count = 0, bytes = 0;',
  'const cap = (line) => { if (count >= 400 || bytes >= 120000) return false; count++; bytes += line.length; return true; };',
  'const fmt = (v) => {',
  '  try {',
  '    if (typeof v === "string") return v;',
  '    if (v instanceof Error) return v.stack || String(v);',
  '    const json = JSON.stringify(v);',
  '    return json === undefined ? String(v) : json;',
  '  } catch { return String(v); }',
  '};',
  'console.log = (...args) => { const line = args.map(fmt).join(" "); if (cap(line)) send("log", { line }); };',
  'console.error = (...args) => { const line = "[stderr] " + args.map(fmt).join(" "); if (cap(line)) send("log", { line }); };',
  'console.warn = console.error;'
];

const WORKER_SOURCE = [
  ...WORKER_PRELUDE,
  'self.onmessage = async (event) => {',
  '  try {',
  '    let value = (0, eval)(event.data.code);',
  '    if (value && typeof value.then === "function") value = await value;',
  '    send("done", { ok: true, result: fmt(value) });',
  '  } catch (error) {',
  '    send("done", { ok: false, error: fmt(error) });',
  '  }',
  '};'
].join("\n");

const STEP_WORKER_SOURCE = [
  ...WORKER_PRELUDE,
  'self.onmessage = (event) => {',
  '  const message = event.data || {};',
  '  if (message.type === "start") {',
  '    try { (0, eval)(message.source); send("ready", {}); }',
  '    catch (error) { send("step-done", { ok: false, error: fmt(error) }); }',
  '    return;',
  '  }',
  '  if (message.type === "next") {',
  '    try {',
  '      const result = globalThis.__nxgen.next();',
  '      send("step", { index: (message.index || 0) + 1, done: result.done === true, value: result.value ?? null });',
  '      if (result.done) send("step-done", { ok: true, error: "" });',
  '    } catch (error) { send("step-done", { ok: false, error: fmt(error) }); }',
  '    return;',
  '  }',
  '  if (message.type === "continue") {',
  '    try {',
  '      let index = message.index || 0;',
  '      let result = globalThis.__nxgen.next();',
  '      while (!result.done) {',
  '        index++;',
  '        send("step", { index, done: false, value: result.value ?? null });',
  '        result = globalThis.__nxgen.next();',
  '      }',
  '      send("step-done", { ok: true, error: "" });',
  '    } catch (error) { send("step-done", { ok: false, error: fmt(error) }); }',
  '  }',
  '};'
].join("\n");

function canUseWorker(): boolean {
  return typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined";
}

function createWorker(source: string): { worker: Worker; url: string } | null {
  const url = URL.createObjectURL(new Blob([source], { type: "application/javascript" }));
  try {
    return { worker: new Worker(url), url };
  } catch {
    try { URL.revokeObjectURL(url); } catch { /* noop */ }
    return null;
  }
}

export function runJavaScript(
  code: string,
  options: { timeoutMs?: number } = {}
): Promise<JsRunResult> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const started = Date.now();

  return new Promise<JsRunResult>((resolve) => {
    if (!canUseWorker()) {
      resolve({
        ok: false,
        logs: [],
        result: "",
        error: "Sandbox de JavaScript indisponível neste ambiente.",
        durationMs: 0,
        timedOut: false
      });
      return;
    }

    const logs: string[] = [];
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let worker: Worker | null = null;
    let url = "";

    const finish = (partial: Omit<JsRunResult, "logs" | "durationMs">) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { worker?.terminate(); } catch { /* noop */ }
      if (url) { try { URL.revokeObjectURL(url); } catch { /* noop */ } }
      resolve({ ...partial, logs, durationMs: Date.now() - started });
    };

    const created = createWorker(WORKER_SOURCE);
    if (!created) {
      finish({ ok: false, result: "", error: "Falha ao criar o sandbox.", timedOut: false });
      return;
    }
    worker = created.worker;
    url = created.url;

    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; line?: string; ok?: boolean; result?: string; error?: string };
      if (data?.type === "log" && typeof data.line === "string") {
        logs.push(data.line);
        return;
      }
      if (data?.type === "done") {
        finish({
          ok: data.ok === true,
          result: data.result ?? "",
          error: data.error ?? "",
          timedOut: false
        });
      }
    };
    worker.onerror = (event: ErrorEvent) => {
      finish({ ok: false, result: "", error: event.message || "Erro no sandbox.", timedOut: false });
    };

    timer = setTimeout(() => {
      finish({
        ok: false,
        result: "",
        error: `Tempo limite (${timeoutMs} ms) excedido. O código foi interrompido.`,
        timedOut: true
      });
    }, timeoutMs);

    worker.postMessage({ code });
  });
}

// ------------------------------------------------------------------ passo a passo

export interface StepSnapshot {
  index: number;
  done: boolean;
  variables: Record<string, unknown>;
}

export interface StepSession {
  next(): void;
  continueAll(): void;
  stop(): void;
}

export interface StepSessionOptions {
  /** Código gerado por `buildStepProgram`. */
  program: string;
  onLog?: (line: string) => void;
  onStep?: (snapshot: StepSnapshot) => void;
  onDone?: (result: { ok: boolean; error: string }) => void;
  /** Tempo máximo de UM passo (para pegar loop infinito). */
  stepTimeoutMs?: number;
}

export function startStepSession(options: StepSessionOptions): StepSession | null {
  if (!canUseWorker()) return null;

  const created = createWorker(STEP_WORKER_SOURCE);
  if (!created) return null;
  const { worker, url } = created;

  let index = 0;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutMs = options.stepTimeoutMs ?? 5000;

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    try { worker.terminate(); } catch { /* noop */ }
    try { URL.revokeObjectURL(url); } catch { /* noop */ }
  };

  const finish = (result: { ok: boolean; error: string }) => {
    if (finished) return;
    finished = true;
    cleanup();
    options.onDone?.(result);
  };

  const armTimer = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      finish({ ok: false, error: `Um passo demorou mais de ${timeoutMs} ms e foi interrompido.` });
    }, timeoutMs);
  };

  worker.onmessage = (event: MessageEvent) => {
    const data = event.data as {
      type?: string; line?: string; index?: number; done?: boolean;
      value?: unknown; ok?: boolean; error?: string;
    };
    if (data?.type === "log" && typeof data.line === "string") {
      options.onLog?.(data.line);
      return;
    }
    if (data?.type === "step") {
      armTimer();
      index = data.index ?? index;
      const variables = (data.value && typeof data.value === "object")
        ? data.value as Record<string, unknown>
        : {};
      options.onStep?.({ index, done: data.done === true, variables });
      return;
    }
    if (data?.type === "step-done") {
      finish({ ok: data.ok === true, error: data.error ?? "" });
    }
  };
  worker.onerror = (event: ErrorEvent) => {
    finish({ ok: false, error: event.message || "Erro no sandbox." });
  };

  armTimer();
  worker.postMessage({ type: "start", source: options.program });

  return {
    next() {
      if (finished) return;
      armTimer();
      worker.postMessage({ type: "next", index });
    },
    continueAll() {
      if (finished) return;
      armTimer();
      worker.postMessage({ type: "continue", index });
    },
    stop() {
      finish({ ok: false, error: "Execução interrompida pelo usuário." });
    }
  };
}
