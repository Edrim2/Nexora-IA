import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult
} from "./types";

interface FreeAIConfig {
  provider: "groq" | "huggingface";
  apiKey: string;
  model?: string;
}

interface ProviderInfo {
  name: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  keyUrl: string;
  freeTier: string;
}

const PROVIDERS: Record<string, ProviderInfo> = {
  groq: {
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1/chat/completions",
    defaultModel: "llama-3.3-70b-versatile",
    models: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "mixtral-8x7b-32768",
      "gemma2-9b-it"
    ],
    keyUrl: "https://console.groq.com/keys",
    freeTier: "Gratuito com limite de requisições por minuto"
  },
  huggingface: {
    name: "Hugging Face",
    baseUrl: "https://api-inference.huggingface.co/models",
    defaultModel: "meta-llama/Llama-3.2-3B-Instruct",
    models: [
      "meta-llama/Llama-3.2-3B-Instruct",
      "mistralai/Mistral-7B-Instruct-v0.3",
      "google/gemma-2-2b-it"
    ],
    keyUrl: "https://huggingface.co/settings/tokens",
    freeTier: "Gratuito com rate limiting"
  }
};

export class FreeAIEngine implements AIEngine {
  readonly id = "cloud" as const;
  private config: FreeAIConfig;

  constructor(config: FreeAIConfig) {
    this.config = config;
  }

  updateConfig(config: Partial<FreeAIConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): FreeAIConfig {
    return { ...this.config };
  }

  getProviderInfo(): ProviderInfo {
    return PROVIDERS[this.config.provider];
  }

  static getProviders(): Record<string, ProviderInfo> {
    return PROVIDERS;
  }

  async isAvailable(): Promise<boolean> {
    return this.config.apiKey.length > 0;
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    if (options.signal?.aborted) {
      throw new DOMException("Operação cancelada.", "AbortError");
    }

    const messages: ChatMessage[] = [
      ...options.history,
      { role: "user", content: prompt }
    ];

    if (this.config.provider === "groq") {
      return this.generateGroq(messages, options.signal);
    }

    return this.generateHuggingFace(messages, options.signal);
  }

  private async generateGroq(
    messages: ChatMessage[],
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${this.config.apiKey}`
        },
        body: JSON.stringify({
          model: this.config.model || PROVIDERS.groq.defaultModel,
          messages: messages.map(m => ({
            role: m.role,
            content: m.content
          })),
          temperature: 0.7,
          max_tokens: 1024
        }),
        signal
      }
    );

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData?.error?.message ||
        `Groq respondeu com HTTP ${response.status}.`
      );
    }

    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content;

    if (!text?.trim()) {
      throw new Error("Groq não retornou uma resposta válida.");
    }

    return {
      text: text.trim(),
      provider: "cloud",
      model: data.model || this.config.model
    };
  }

  private async generateHuggingFace(
    messages: ChatMessage[],
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const model = this.config.model || PROVIDERS.huggingface.defaultModel;
    const url = `https://api-inference.huggingface.co/models/${model}`;

    // Convert messages to a single prompt for HF
    const prompt = messages
      .map(m => {
        if (m.role === "system") return `System: ${m.content}`;
        if (m.role === "user") return `User: ${m.content}`;
        return `Assistant: ${m.content}`;
      })
      .join("\n") + "\nAssistant:";

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.config.apiKey}`
      },
      body: JSON.stringify({
        inputs: prompt,
        parameters: {
          max_new_tokens: 512,
          temperature: 0.7,
          return_full_text: false
        }
      }),
      signal
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData?.error ||
        `Hugging Face respondeu com HTTP ${response.status}.`
      );
    }

    const data = await response.json();
    let text = "";

    if (Array.isArray(data)) {
      text = data[0]?.generated_text || "";
    } else if (typeof data === "object" && data.generated_text) {
      text = data.generated_text;
    } else if (typeof data === "string") {
      text = data;
    }

    if (!text?.trim()) {
      throw new Error("Hugging Face não retornou uma resposta válida.");
    }

    return {
      text: text.trim(),
      provider: "cloud",
      model
    };
  }
}
