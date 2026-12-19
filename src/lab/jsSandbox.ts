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

const WORKER_SOURCE = [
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
  'console.warn = console.error;',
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

export function runJavaScript(
  code: string,
  options: { timeoutMs?: number } = {}
): Promise<JsRunResult> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const started = Date.now();

  return new Promise<JsRunResult>((resolve) => {
    if (typeof Worker === "undefined" || typeof Blob === "undefined") {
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

    try {
      url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "application/javascript" }));
      worker = new Worker(url);
    } catch (error) {
      finish({
        ok: false,
        result: "",
        error: error instanceof Error ? error.message : "Falha ao criar o sandbox.",
        timedOut: false
      });
      return;
    }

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
