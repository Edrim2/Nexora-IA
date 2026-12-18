export interface CoreMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ProviderEnv {
  CLOUD_API_URL?: string;
  CLOUD_API_KEY?: string;
  CLOUD_MODEL?: string;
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
