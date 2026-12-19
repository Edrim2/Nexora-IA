import { Capacitor, CapacitorHttp } from "@capacitor/core";

/**
 * HTTP dos provedores de IA.
 *
 * No WebView do Android (`isNativePlatform()`), usa `CapacitorHttp` para fazer a
 * requisição pelo lado nativo e evitar CORS/mixed-content — que aparecem no app
 * como o erro genérico "Failed to fetch". Em web/Node/testes usa `fetch`.
 */
export interface AiFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

export interface AiFetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

const CONNECT_TIMEOUT_MS = 15000;
const READ_TIMEOUT_MS = 120000;
const WEB_TIMEOUT_MS = 180000;

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function createResponse(status: number, rawText: string, parsed?: unknown): AiFetchResponse {
  const text = rawText;
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return text;
    },
    async json() {
      if (parsed !== undefined) return parsed;
      if (!text.trim()) return null;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    }
  };
}

function networkError(signal?: AbortSignal, detail?: string): Error {
  if (signal?.aborted) return new Error("Requisição cancelada.");
  const suffix = detail?.trim() ? ` (${detail.trim()})` : "";
  return new Error(
    `Falha de conexão com o provedor de IA. Verifique a internet e o endpoint configurado${suffix}.`
  );
}

async function nativeFetch(
  url: string,
  method: string,
  init: AiFetchInit
): Promise<AiFetchResponse> {
  if (init.signal?.aborted) throw networkError(init.signal);

  let data: unknown;
  if (init.body !== undefined && init.body !== "") {
    try {
      data = JSON.parse(init.body) as unknown;
    } catch {
      data = init.body;
    }
  }

  let response: { status: number; data: unknown };
  try {
    response = await CapacitorHttp.request({
      url,
      method,
      headers: init.headers ?? {},
      data,
      connectTimeout: CONNECT_TIMEOUT_MS,
      readTimeout: READ_TIMEOUT_MS
    });
  } catch (error) {
    if (init.signal?.aborted) throw networkError(init.signal);
    const detail = error instanceof Error ? error.message : String(error ?? "");
    // Não inclui cabeçalhos/chaves no erro.
    throw networkError(undefined, detail.split("\n")[0]?.slice(0, 180));
  }

  if (init.signal?.aborted) throw networkError(init.signal);
  if (!response || !Number.isFinite(response.status)) {
    throw networkError();
  }
  if (response.status <= 0) {
    throw networkError();
  }

  const value = response.data;
  const rawText = typeof value === "string"
    ? value
    : value === null || value === undefined
      ? ""
      : JSON.stringify(value);
  const parsed = value !== null && typeof value === "object" ? value : undefined;
  return createResponse(response.status, rawText, parsed);
}

async function webFetch(
  url: string,
  method: string,
  init: AiFetchInit
): Promise<AiFetchResponse> {
  // Combina o cancelamento do usuário com um limite de tempo (quando suportado).
  let signal = init.signal;
  try {
    const aborter = globalThis.AbortSignal;
    if (aborter && typeof aborter.timeout === "function") {
      const timeout = aborter.timeout(WEB_TIMEOUT_MS);
      signal = signal && typeof aborter.any === "function"
        ? aborter.any([signal, timeout])
        : signal ?? timeout;
    }
  } catch {
    signal = init.signal;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: init.headers,
      body: init.body,
      signal
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new Error("O provedor de IA demorou demais para responder. Tente novamente.");
    }
    const detail = error instanceof Error ? error.message : String(error ?? "");
    throw networkError(undefined, detail);
  }

  let text = "";
  if (typeof response.text === "function") {
    text = await response.text();
  } else if (typeof response.json === "function") {
    const payload = await response.json();
    text = JSON.stringify(payload ?? null);
  }
  return createResponse(response.status, text);
}

export async function aiFetch(
  url: string,
  init: AiFetchInit = {}
): Promise<AiFetchResponse> {
  const method = (init.method ?? "GET").toUpperCase();
  if (isNative()) return nativeFetch(url, method, init);
  return webFetch(url, method, init);
}
