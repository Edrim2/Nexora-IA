import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult,
  MessageRole
} from "./types.ts";
import { buildUserContent, type UserContentPart } from "./images.ts";
import { aiFetch, type AiFetchResponse } from "./aiFetch.ts";
import { streamChatCompletion } from "./streaming.ts";

/**
 * NEXORA ENGINE — provedor de IA próprio da NEXORA.
 *
 * Fala o contrato NEXORA (compatível com OpenAI Chat Completions):
 *   POST {baseUrl}/chat/completions
 *   GET  {baseUrl}/models
 *
 * O modelo próprio padrão é `nexora-1`. O endpoint e a chave são configurados
 * pelo usuário nas Configurações do app e podem apontar para a infraestrutura
 * NEXORA oficial ou para um gateway NEXORA próprio.
 *
 * Nada é simulado: sem endpoint/chave válidos, o provedor se declara
 * indisponível e a geração falha com erro explícito.
 */
export const NEXORA_PROVIDER_ID = "nexora";
export const NEXORA_DEFAULT_MODEL = "nexora-1";
export const NEXORA_DEFAULT_BASE_URL = "https://api.nexora.ai/v1";
export const NEXORA_MODELS = [NEXORA_DEFAULT_MODEL] as const;

export interface NexoraEngineConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export interface NexoraEngineStatus {
  available: boolean;
  message: string;
  server: string;
  model: string;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
  text?: unknown;
  model?: unknown;
  error?: unknown;
}

interface ModelsResponse {
  data?: Array<{ id?: unknown }>;
}

function normalizeBaseUrl(value: string | undefined): string {
  return (value ?? "").trim().replace(/\/+$/, "");
}

function isLocalEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function errorMessageFromPayload(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const error = record.error;
    if (typeof error === "string" && error.trim()) return error;
    if (error && typeof error === "object") {
      const message = (error as Record<string, unknown>).message;
      if (typeof message === "string" && message.trim()) return message;
    }
    if (typeof record.message === "string" && record.message.trim()) return record.message;
  }
  return `NEXORA respondeu com HTTP ${status}.`;
}

function extractText(payload: ChatCompletionResponse): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === "string" && content.trim()) return content.trim();
  if (typeof payload.text === "string" && payload.text.trim()) return payload.text.trim();
  throw new Error("NEXORA não retornou uma resposta válida.");
}

function extractModel(payload: ChatCompletionResponse): string | null {
  return typeof payload.model === "string" && payload.model.trim()
    ? payload.model.trim()
    : null;
}

export class NexoraEngine implements AIEngine {
  readonly id = NEXORA_PROVIDER_ID;

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;

  constructor(config: NexoraEngineConfig = {}) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl ?? NEXORA_DEFAULT_BASE_URL);
    this.apiKey = (config.apiKey ?? "").trim();
    this.model = (config.model ?? "").trim() || NEXORA_DEFAULT_MODEL;
  }

  private hasCredentials(): boolean {
    if (!this.baseUrl) return false;
    return this.apiKey.length > 0 || isLocalEndpoint(this.baseUrl);
  }

  async isAvailable(): Promise<boolean> {
    return this.hasCredentials();
  }

  async getStatus(): Promise<NexoraEngineStatus> {
    if (!this.baseUrl) {
      return {
        available: false,
        message: "Configure o endpoint do provedor NEXORA nas Configurações.",
        server: this.baseUrl,
        model: this.model
      };
    }

    if (!this.hasCredentials()) {
      return {
        available: false,
        message: "Configure a chave de API do provedor NEXORA nas Configurações.",
        server: this.baseUrl,
        model: this.model
      };
    }

    return {
      available: true,
      message: `Provedor NEXORA configurado · modelo ${this.model}.`,
      server: this.baseUrl,
      model: this.model
    };
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    const clean = prompt.trim();
    if (!clean) throw new Error("Digite uma mensagem antes de enviar.");
    if (!this.baseUrl) throw new Error("NEXORA: endpoint do provedor não configurado.");
    if (!this.hasCredentials()) {
      throw new Error("NEXORA: chave de API do provedor não configurada.");
    }

    const model = (options.model ?? "").trim() || this.model;

    const messages: Array<{ role: MessageRole; content: string | UserContentPart[] }> = [];
    const systemPrompt = options.systemPrompt?.trim();
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push(...(options.history ?? []));
    messages.push({ role: "user", content: buildUserContent(clean, options.images) });

    const requestPayload = {
      model,
      messages,
      max_tokens: options.maxTokens ?? 512,
      temperature: options.temperature ?? 0.7
    };
    const url = `${this.baseUrl}/chat/completions`;

    // Streaming quando o ambiente permite (web / servidor com CORS).
    if (options.onToken) {
      try {
        const streamed = await streamChatCompletion({
          url,
          headers: this.headers(),
          payload: requestPayload,
          onToken: options.onToken,
          signal: options.signal
        });
        if (streamed.text.trim()) {
          return {
            text: streamed.text.trim(),
            provider: NEXORA_PROVIDER_ID,
            model: streamed.model ?? model
          };
        }
      } catch {
        // Cai no modo normal (ex.: CORS no WebView do Android).
      }
    }

    let response: AiFetchResponse;
    try {
      response = await aiFetch(url, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ ...requestPayload, stream: false }),
        signal: options.signal
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`NEXORA: falha ao conectar ao provedor (${detail}).`);
    }

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(errorMessageFromPayload(payload, response.status));
    }

    const payload = (await response.json().catch(() => null)) as ChatCompletionResponse | null;
    if (!payload) throw new Error("NEXORA não retornou uma resposta válida.");
    if (payload.error) throw new Error(errorMessageFromPayload(payload, response.status));

    return {
      text: extractText(payload),
      provider: NEXORA_PROVIDER_ID,
      model: extractModel(payload) ?? model
    };
  }

  async listModels(): Promise<string[]> {
    const own = this.model || NEXORA_DEFAULT_MODEL;
    if (!this.hasCredentials()) return [own];

    try {
      const response = await aiFetch(`${this.baseUrl}/models`, {
        headers: this.headers()
      });
      if (!response.ok) return [own];

      const payload = (await response.json()) as ModelsResponse;
      const models = (payload.data ?? [])
        .map(entry => entry?.id)
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0);

      return [...new Set([own, ...models])];
    } catch {
      return [own];
    }
  }
}

export { isLocalEndpoint as isLocalNexoraEndpoint, extractText as extractNexoraText };
