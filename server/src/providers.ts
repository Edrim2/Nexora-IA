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
