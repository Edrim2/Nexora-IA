import { Capacitor } from "@capacitor/core";
import { registerPlugin } from "@capacitor/core";

import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult
} from "./types.ts";

import {
  CONTRACT_VERSION,
  DEFAULT_MAX_TOKENS,
  LOCAL_AI_PLUGIN_NAME,
  LOCAL_AI_SERVER,
  buildLocalAIRequest,
  extractModel,
  extractText,
  extractUsage,
  toLlamaCppChatBody,
  type LocalAIStatus,
  type NormalizedLocalAIRequest
} from "./localAiContract.ts";

/** Interface do plugin nativo `LocalAI` (Android). Contrato v1.0.0. */
interface LocalAIPlugin {
  getStatus(): Promise<LocalAIStatus>;
  generate(request: {
    prompt: string;
    history?: ChatMessage[];
    maxTokens?: number;
    temperature?: number;
    systemPrompt?: string;
    requestId?: string;
  }): Promise<{
    text: string;
    provider?: "local";
    engine?: string;
    model?: string | null;
    requestId?: string | null;
    contractVersion?: string;
    usage?: unknown;
  }>;
}

const LocalAI = registerPlugin<LocalAIPlugin>(LOCAL_AI_PLUGIN_NAME);

export interface LocalEngineConfig {
  /** Base do servidor llama.cpp. Padrão `http://127.0.0.1:9931`. */
  baseUrl?: string;
  /** `maxTokens` padrão quando `GenerateOptions` não especifica. */
  maxTokens?: number;
  /** `temperature` padrão. */
  temperature?: number;
  /** Instrução de sistema adicional. */
  systemPrompt?: string;
}

/**
 * Motor de IA local.
 *
 * Android (Capacitor nativo): usa o plugin `LocalAI`, que fala com
 * `llama.cpp` em `http://127.0.0.1:9931`.
 * Web/Node sem plugin nativo: fala diretamente com o mesmo `llama.cpp`
 * usando exatamente o mesmo corpo OpenAI-compatible.
 *
 * Não há modelo embutido e não há resposta simulada: sem servidor local
 * `llama.cpp`, `isAvailable()` retorna `false` e `generate()` rejeita.
 */
export class LocalEngine implements AIEngine {
  readonly id = "local" as const;

  private readonly baseUrl: string;
  private readonly maxTokens: number;
  private readonly temperature?: number;
  private readonly systemPrompt?: string;

  constructor(config: LocalEngineConfig = {}) {
    this.baseUrl = (config.baseUrl ?? LOCAL_AI_SERVER).replace(/\/+$/, "");
    this.maxTokens = config.maxTokens ?? DEFAULT_MAX_TOKENS;
    this.temperature = config.temperature;
    this.systemPrompt = config.systemPrompt;
  }

  /** `true` só se houver servidor local respondendo. Nada é simulado. */
  async isAvailable(): Promise<boolean> {
    try {
      const status = await this.getStatus();
      return status.available;
    } catch {
      return false;
    }
  }

  async getStatus(): Promise<LocalAIStatus> {
    if (this.useNativePlugin()) {
      try {
        const status = await LocalAI.getStatus();
        return {
          available: status.available === true,
          engine: status.engine ?? "llama.cpp",
          model: status.model ?? null,
          message: status.message ?? "",
          server: this.baseUrl,
          contractVersion: status.contractVersion ?? CONTRACT_VERSION
        };
      } catch {
        return {
          available: false,
          engine: "llama.cpp",
          model: null,
          message: "Plugin nativo LocalAI indisponível.",
          server: this.baseUrl,
          contractVersion: CONTRACT_VERSION
        };
      }
    }

    try {
      const response = await fetch(`${this.baseUrl}/health`);
      if (!response.ok) {
        return {
          available: false,
          engine: "llama.cpp",
          model: null,
          message: `Servidor local respondeu HTTP ${response.status}.`,
          server: this.baseUrl,
          contractVersion: CONTRACT_VERSION
        };
      }
      return {
        available: true,
        engine: "llama.cpp",
        model: await this.fetchModelName(),
        message: "Servidor local conectado.",
        server: this.baseUrl,
        contractVersion: CONTRACT_VERSION
      };
    } catch (error) {
      return {
        available: false,
        engine: "llama.cpp",
        model: null,
        message: error instanceof Error ? error.message : "Falha de conexão.",
        server: this.baseUrl,
        contractVersion: CONTRACT_VERSION
      };
    }
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    if (options.signal?.aborted) {
      throw new DOMException("Operação cancelada.", "AbortError");
    }

    const history: ChatMessage[] = options.history ?? [];

    // Validação no lado TS ANTES de cruzar a fronteira nativa.
    const request = buildLocalAIRequest({
      prompt,
      history,
      maxTokens: options.maxTokens ?? this.maxTokens,
      temperature: options.temperature ?? this.temperature,
      systemPrompt: options.systemPrompt ?? this.systemPrompt,
      requestId: options.requestId
    });

    if (this.useNativePlugin()) {
      return this.generateNative(request, options.signal);
    }
    return this.generateDirect(request, options.signal);
  }

  // ------------------------------------------------------------------

  private useNativePlugin(): boolean {
    try {
      return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(LOCAL_AI_PLUGIN_NAME);
    } catch {
      return false;
    }
  }

  private async generateNative(
    request: NormalizedLocalAIRequest,
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    if (signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");

    const nativePromise = LocalAI.generate({
      prompt: request.prompt,
      history: request.history,
      maxTokens: request.maxTokens,
      temperature: request.temperature,
      systemPrompt: request.systemPrompt,
      requestId: request.requestId
    });

    // Não bloqueia a UI: cancela a espera. A chamada nativa segue em background.
    const result = signal
      ? await Promise.race([nativePromise, abortRace(signal)])
      : await nativePromise;

    if (signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");
    if (!result.text?.trim()) {
      throw new Error("O motor local não retornou uma resposta.");
    }

    return {
      text: result.text,
      provider: "local",
      model: result.model ?? null
    };
  }

  private async generateDirect(
    request: NormalizedLocalAIRequest,
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const response = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toLlamaCppChatBody(request)),
      signal
    });

    if (!response.ok) {
      throw new Error(
        `Servidor local respondeu com erro HTTP ${response.status}.`
      );
    }

    const data: unknown = await response.json();

    return {
      text: extractText(data),
      provider: "local",
      model: extractModel(data)
    };
  }

  private async fetchModelName(): Promise<string | null> {
    try {
      const response = await fetch(`${this.baseUrl}/v1/models`);
      if (!response.ok) return null;
      const data = await response.json() as { data?: Array<{ id?: string }> };
      const id = data.data?.[0]?.id;
      return typeof id === "string" && id.length > 0 ? id : null;
    } catch {
      return null;
    }
  }
}

function abortRace(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Operação cancelada.", "AbortError")); return; }
    const onAbort = () => reject(new DOMException("Operação cancelada.", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
