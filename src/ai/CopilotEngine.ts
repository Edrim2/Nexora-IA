import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult
} from "./types.ts";

/**
 * CopilotEngine — provedor GitHub Copilot via GitHub Models (API OpenAI-compatible).
 *
 * - Base: `https://models.github.ai/inference/v1` (GitHub Models).
 * - Auth: `Authorization: Bearer <token>` (token do GitHub, fine-grained com acesso
 *   à inference). Nunca é armazenado em código; vem da configuração do app.
 * - Modelo padrão: `openai/gpt-4o`. Pode ser sobrescrito via `options.model`.
 */
export interface CopilotEngineConfig {
  baseUrl?: string;
  token?: string;
  model?: string;
}

interface CopilotResponse {
  text?: string;
  model?: string;
  error?: string | { message?: string };
  choices?: Array<{ message?: { content?: unknown } }>;
}

export class CopilotEngine implements AIEngine {
  readonly id = "copilot" as const;
  private readonly baseUrl: string;
  private readonly token: string | null;
  private readonly model: string;

  constructor(config: CopilotEngineConfig = {}) {
    this.baseUrl = (config.baseUrl ?? "https://models.github.ai/inference/v1").replace(/\/+$/, "");
    this.token = config.token ?? null;
    this.model = config.model ?? "openai/gpt-4o";
  }

  async isAvailable(): Promise<boolean> {
    // A inferência no GitHub Models exige token do GitHub.
    return !!this.token;
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    if (!this.token) throw new Error("Copilot: token do GitHub não configurado.");

    const messages: ChatMessage[] = [];
    const systemPrompt = options.systemPrompt?.trim();
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push(...(options.history ?? []));
    messages.push({ role: "user", content: prompt });

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.token}`
      },
      body: JSON.stringify({
        model: options.model ?? this.model,
        messages,
        max_tokens: options.maxTokens ?? 512,
        temperature: options.temperature ?? 0.7
      }),
      signal: options.signal
    });

    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as CopilotResponse | null;
      const detail = data?.error;
      const message = typeof detail === "string"
        ? detail
        : detail?.message ?? `Copilot respondeu com HTTP ${response.status}.`;
      throw new Error(message);
    }

    const data = (await response.json()) as CopilotResponse;
    if (data.error) {
      throw new Error(typeof data.error === "string" ? data.error : data.error.message ?? "Erro no Copilot.");
    }
    const content = data.choices?.[0]?.message?.content;
    const text = typeof content === "string" && content.trim()
      ? content.trim()
      : data.text?.trim();
    if (!text) throw new Error("Copilot não retornou uma resposta válida.");

    return { text, provider: "cloud", model: data.model ?? options.model ?? this.model };
  }

  async listModels(): Promise<string[]> {
    if (!this.token) return [];
    const response = await fetch(`${this.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: undefined
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { data?: Array<{ id?: string }> };
    const models = (data.data ?? [])
      .map(entry => entry?.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    return models;
  }
}
