/**
 * Streaming de respostas OpenAI-compatible (SSE).
 *
 * Usa `fetch` com ReadableStream quando o ambiente permite; se falhar (ex.:
 * CORS no WebView do Android), quem chamou cai no modo normal.
 */
export interface StreamDelta {
  text?: string;
  model?: string;
  done?: boolean;
}

/** Interpreta uma linha SSE `data: {...}`. */
export function parseSseLine(line: string): StreamDelta | null {
  const trimmed = (line ?? "").trim();
  if (!trimmed.startsWith("data:")) return null;

  const payload = trimmed.slice(5).trim();
  if (!payload) return null;
  if (payload === "[DONE]") return { done: true };

  try {
    const parsed = JSON.parse(payload) as {
      model?: unknown;
      choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }>;
    };
    const raw = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content;
    const text = typeof raw === "string" && raw.length > 0 ? raw : undefined;
    const model = typeof parsed.model === "string" ? parsed.model : undefined;
    if (!text && !model) return null;
    return { ...(text ? { text } : {}), ...(model ? { model } : {}) };
  } catch {
    return null;
  }
}

export interface StreamOptions {
  url: string;
  headers: Record<string, string>;
  /** Corpo sem `stream` (a função adiciona `stream: true`). */
  payload: Record<string, unknown>;
  onToken: (delta: string) => void;
  signal?: AbortSignal;
}

export async function streamChatCompletion(options: StreamOptions): Promise<{ text: string; model: string | null }> {
  if (typeof fetch !== "function") throw new Error("Streaming indisponível neste ambiente.");

  const response = await fetch(options.url, {
    method: "POST",
    headers: options.headers,
    body: JSON.stringify({ ...options.payload, stream: true }),
    signal: options.signal
  });
  if (!response.ok || !response.body) {
    throw new Error(`Streaming falhou (HTTP ${response.status}).`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let model: string | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let index: number;
    while ((index = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      const parsed = parseSseLine(line);
      if (!parsed) continue;
      if (parsed.text) {
        text += parsed.text;
        options.onToken(parsed.text);
      }
      if (parsed.model) model = parsed.model;
    }
  }

  return { text, model };
}
