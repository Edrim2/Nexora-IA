
import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult
} from "./types.ts";
import { aiFetch } from "./aiFetch.ts";

export interface CloudEngineConfig {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
}

interface CloudResponse {
  text?: string;
  model?: string;
  error?: string | { message?: string };
}

/**
 * Cliente para um servidor próprio compatível com o contrato `/api/chat`.
 * Opcional; só é usado se o usuário configurar a URL nas Configurações.
 */
export class CloudEngine implements AIEngine {
  readonly id = "cloud" as const;
  private baseUrl: string;
  private model: string | null;
  private apiKey: string | null;

  constructor(config: CloudEngineConfig = {}) {
    this.baseUrl = (config.baseUrl ?? "").trim().replace(/\/+$/, "");
    this.model = (config.model ?? "").trim() || null;
    this.apiKey = (config.apiKey ?? "").trim() || null;
  }

  async isAvailable(): Promise<boolean> {
    return this.baseUrl.length > 0;
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    if (!this.baseUrl) throw new Error("Servidor próprio não configurado.");

    const messages: ChatMessage[] = [];
    const systemPrompt = options.systemPrompt?.trim();
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push(...(options.history ?? []));
    messages.push({ role: "user", content: prompt });

    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;

    const response = await aiFetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        messages,
        model: (options.model ?? "").trim() || this.model || undefined,
        max_tokens: options.maxTokens,
        temperature: options.temperature
      }),
      signal: options.signal
    });

    if (!response.ok) {
      throw new Error(
        "Servidor de IA respondeu com erro HTTP " + response.status + "."
      );
    }
    const data = await response.json() as CloudResponse;

    if (data.error) {
      throw new Error(
        typeof data.error === "string"
          ? data.error
          : data.error.message ?? "Servidor de IA retornou um erro."
      );
    }

    if (!data.text?.trim()) {
      throw new Error("O servidor não retornou uma resposta válida.");
    }

    return {
      text: data.text,
      provider: "cloud",
      model: data.model ?? null
    };
  }
}
