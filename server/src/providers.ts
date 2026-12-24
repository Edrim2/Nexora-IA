export interface CoreMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Binding de Workers AI do Cloudflare (env.AI). */
export interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface ProviderEnv {
  CLOUD_API_URL?: string;
  CLOUD_API_KEY?: string;
  CLOUD_MODEL?: string;
  /** Workers AI: permite rodar o modelo na própria Cloudflare. */
  AI?: WorkersAiBinding;
}

/** Modelo padrão quando o upstream é Workers AI. */
export const WORKERS_AI_DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct";

/** Há algum upstream utilizável (API OpenAI-compatible ou Workers AI)? */
export function hasUpstream(env: ProviderEnv): boolean {
  const api = Boolean(env.CLOUD_API_URL && env.CLOUD_API_KEY && (env.CLOUD_MODEL ?? "").trim());
  return api || Boolean(env.AI);
}

export interface ProviderGenerateOptions {
  model?: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

interface ProviderResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  model?: string;
  error?: {
    message?: string;
  };
}

export async function generateCloudResponse(
  messages: CoreMessage[],
  env: ProviderEnv,
  options: ProviderGenerateOptions = {}
): Promise<{ text: string; model: string }> {
  const { CLOUD_API_URL, CLOUD_API_KEY } = env;
  const model = (options.model ?? env.CLOUD_MODEL ?? "").trim();

  if (!CLOUD_API_URL || !CLOUD_API_KEY || !model) {
    throw new Error("Provedor de IA não configurado.");
  }

  let response: Response;
  try {
    response = await fetch(CLOUD_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${CLOUD_API_KEY}`
      },
      body: JSON.stringify({
        model,
        messages,
        ...(typeof options.maxTokens === "number" ? { max_tokens: options.maxTokens } : {}),
        ...(typeof options.temperature === "number" ? { temperature: options.temperature } : {})
      }),
      signal: options.signal
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error("Falha ao conectar ao provedor de IA.");
  }

  if (!response.ok) {
    throw new Error(
      `Provedor de IA respondeu com HTTP ${response.status}.`
    );
  }

  const data = await response.json() as ProviderResponse;

  if (data.error?.message) {
    throw new Error("O provedor de IA recusou a solicitação.");
  }

  const text = data.choices?.[0]?.message?.content;

  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Resposta inválida do provedor de IA.");
  }

  return {
    text,
    model: typeof data.model === "string" && data.model.trim() ? data.model.trim() : model
  };
}


/**
 * Geração em streaming (SSE) de um upstream OpenAI-compatible.
 * Repassa os deltas de conteúdo na medida em que chegam.
 */
export async function generateCloudStream(
  messages: CoreMessage[],
  env: ProviderEnv,
  options: ProviderGenerateOptions & { model: string; onDelta: (text: string) => void }
): Promise<{ text: string; model: string }> {
  const { CLOUD_API_URL, CLOUD_API_KEY } = env;
  const model = options.model.trim();

  if (!CLOUD_API_URL || !CLOUD_API_KEY || !model) {
    throw new Error("Provedor de IA não configurado.");
  }

  let response: Response;
  try {
    response = await fetch(CLOUD_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${CLOUD_API_KEY}`,
        "Accept": "text/event-stream"
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        ...(typeof options.maxTokens === "number" ? { max_tokens: options.maxTokens } : {}),
        ...(typeof options.temperature === "number" ? { temperature: options.temperature } : {})
      }),
      signal: options.signal
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error("Falha ao conectar ao provedor de IA.");
  }

  if (!response.ok || !response.body) {
    throw new Error(`Provedor de IA respondeu com HTTP ${response.status}.`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let upstreamModel = model;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const parsed = JSON.parse(payload) as ProviderStreamChunk;
      if (typeof parsed.model === "string" && parsed.model.trim()) {
        upstreamModel = parsed.model.trim();
      }
      const delta = parsed.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta.length > 0) {
        text += delta;
        options.onDelta(delta);
      }
      if (parsed.error?.message) throw new Error("O provedor de IA recusou a solicitação.");
    } catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf("\n")) !== -1) {
      processLine(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
    }
  }
  if (buffer.trim()) processLine(buffer);

  if (!text.trim()) throw new Error("Resposta inválida do provedor de IA.");
  return { text, model: upstreamModel };
}

interface ProviderStreamChunk {
  model?: unknown;
  choices?: Array<{ delta?: { content?: unknown } }>;
  error?: { message?: string };
}

/** Geração pelo Workers AI (binding do Cloudflare), sem GPU própria. */
export async function generateWorkersAiResponse(
  messages: CoreMessage[],
  ai: WorkersAiBinding,
  options: ProviderGenerateOptions & { model: string }
): Promise<{ text: string; model: string }> {
  const raw = await ai.run(options.model, {
    messages,
    ...(typeof options.maxTokens === "number" ? { max_tokens: options.maxTokens } : {}),
    ...(typeof options.temperature === "number" ? { temperature: options.temperature } : {})
  });

  const record = (raw ?? {}) as Record<string, unknown>;

  // Alguns modelos devolvem { response: "texto" }; outros, formato OpenAI.
  const fromChoices = Array.isArray(record.choices)
    ? (record.choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content
    : undefined;

  const text = typeof record.response === "string"
    ? record.response
    : typeof fromChoices === "string"
      ? fromChoices
      : "";

  if (!text.trim()) throw new Error("Resposta inválida do Workers AI.");
  return { text: text.trim(), model: options.model };
}
