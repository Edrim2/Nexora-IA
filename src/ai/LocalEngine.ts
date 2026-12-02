
import { Capacitor, registerPlugin } from "@capacitor/core";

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
  toLlamaCppChatBody,
  type LocalAIStatus,
  type NormalizedLocalAIRequest
} from "./localAiContract.ts";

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
  baseUrl?: string;
  maxTokens?: number;
  temperature?: number;
  systemPrompt?: string;
}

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

  async isAvailable(): Promise<boolean> {
    const status = await this.getStatus();
    return status.available;
  }

  async getStatus(): Promise<LocalAIStatus> {
    let nativePlatform = false;
    let pluginAvailable = false;

    try {
      nativePlatform = Capacitor.isNativePlatform();
      pluginAvailable = Capacitor.isPluginAvailable(LOCAL_AI_PLUGIN_NAME);
    } catch (error) {
      return this.unavailable(
        `Falha ao verificar o ambiente Capacitor: ${this.errorMessage(error)}`
      );
    }

    // Android: não usar fetch do WebView como substituto silencioso.
    // Isso poderia esconder problemas de registro do plugin ou CORS.
    if (nativePlatform && !pluginAvailable) {
      return this.unavailable(
        "PLUGIN AUSENTE: o APK não reconheceu o plugin nativo LocalAI. É necessário verificar o registro e a compilação Android."
      );
    }

    // Android com plugin registrado.
    if (nativePlatform && pluginAvailable) {
      try {
        const status = await LocalAI.getStatus();

        return {
          available: status.available === true,
          engine: status.engine || "llama.cpp",
          model: status.model ?? null,
          message: status.available
            ? "Plugin LocalAI conectado ao servidor."
            : `PLUGIN OK, SERVIDOR NÃO ACESSÍVEL: ${status.message || "sem resposta do servidor."}`,
          server: this.baseUrl,
          contractVersion: status.contractVersion || CONTRACT_VERSION
        };
      } catch (error) {
        return this.unavailable(
          `PLUGIN REGISTRADO, MAS A CHAMADA NATIVA FALHOU: ${this.errorMessage(error)}`
        );
      }
    }

    // Navegador ou ambiente não nativo.
    try {
      const response = await fetch(`${this.baseUrl}/health`, {
        method: "GET",
        cache: "no-store"
      });

      if (!response.ok) {
        return this.unavailable(
          `Servidor respondeu HTTP ${response.status}.`
        );
      }

      return {
        available: true,
        engine: "llama.cpp",
        model: await this.fetchModelName(),
        message: "Servidor local conectado pelo navegador.",
        server: this.baseUrl,
        contractVersion: CONTRACT_VERSION
      };
    } catch (error) {
      return this.unavailable(
        `Falha de conexão pelo navegador: ${this.errorMessage(error)}`
      );
    }
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    if (options.signal?.aborted) {
      throw new DOMException("Operação cancelada.", "AbortError");
    }

    const request = buildLocalAIRequest({
      prompt,
      history: options.history ?? [],
      maxTokens: options.maxTokens ?? this.maxTokens,
      temperature: options.temperature ?? this.temperature,
      systemPrompt: options.systemPrompt ?? this.systemPrompt,
      requestId: options.requestId
    });

    const nativePlatform = Capacitor.isNativePlatform();
    const pluginAvailable = Capacitor.isPluginAvailable(LOCAL_AI_PLUGIN_NAME);

    if (nativePlatform && !pluginAvailable) {
      throw new Error(
        "O plugin LocalAI não está registrado neste APK. É necessário gerar uma nova compilação Android."
      );
    }

    if (nativePlatform) {
      return this.generateNative(request, options.signal);
    }

    return this.generateDirect(request, options.signal);
  }

  private unavailable(message: string): LocalAIStatus {
    return {
      available: false,
      engine: "llama.cpp",
      model: null,
      message,
      server: this.baseUrl,
      contractVersion: CONTRACT_VERSION
    };
  }

  private errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
  }

  private async generateNative(
    request: NormalizedLocalAIRequest,
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    if (signal?.aborted) {
      throw new DOMException("Operação cancelada.", "AbortError");
    }

    const nativePromise = LocalAI.generate({
      prompt: request.prompt,
      history: request.history,
      maxTokens: request.maxTokens,
      temperature: request.temperature,
      systemPrompt: request.systemPrompt,
      requestId: request.requestId
    });

    const result = signal
      ? await Promise.race([nativePromise, abortRace(signal)])
      : await nativePromise;

    if (signal?.aborted) {
      throw new DOMException("Operação cancelada.", "AbortError");
    }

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
      headers: {
        "Content-Type": "application/json"
      },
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
      const response = await fetch(`${this.baseUrl}/v1/models`, {
        cache: "no-store"
      });

      if (!response.ok) return null;

      const data = await response.json() as {
        data?: Array<{ id?: string }>;
      };

      const id = data.data?.[0]?.id;

      return typeof id === "string" && id.length > 0
        ? id
        : null;
    } catch {
      return null;
    }
  }
}

function abortRace(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Operação cancelada.", "AbortError"));
      return;
    }

    const onAbort = () => {
      reject(new DOMException("Operação cancelada.", "AbortError"));
    };

    signal.addEventListener("abort", onAbort, { once: true });
  });
}
