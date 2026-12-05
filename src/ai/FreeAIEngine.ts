import type {
  AIEngine,
  ChatMessage,
  GenerateOptions,
  GenerateResult
} from "./types";

interface FreeAIConfig {
  provider: string;
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

interface ProviderInfo {
  name: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  keyUrl: string;
  freeTier: string;
  openAICompatible: boolean;
  noKeyRequired: boolean;
}

const PROVIDERS: Record<string, ProviderInfo> = {
  pollinations: {
    name: "Pollinations (Gratuito, sem chave)",
    baseUrl: "https://text.pollinations.ai",
    defaultModel: "openai",
    models: [
      "openai",
      "mistral",
      "llama",
      "claude",
      "gemini",
      "deepseek"
    ],
    keyUrl: "",
    freeTier: "100% gratuito - sem necessidade de chave API",
    openAICompatible: false,
    noKeyRequired: true
  },
  groq: {
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1/chat/completions",
    defaultModel: "llama-3.3-70b-versatile",
    models: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "llama-3.1-70b-versatile",
      "mixtral-8x7b-32768",
      "gemma2-9b-it",
      "deepseek-r1-distill-llama-70b"
    ],
    keyUrl: "https://console.groq.com/keys",
    freeTier: "Gratuito com limite de requisições por minuto",
    openAICompatible: true,
    noKeyRequired: false
  },
  openrouter: {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    models: [
      "meta-llama/llama-3.3-70b-instruct:free",
      "google/gemini-2.0-flash-exp:free",
      "mistralai/mistral-7b-instruct:free",
      "deepseek/deepseek-r1:free",
      "qwen/qwen-2.5-72b-instruct:free"
    ],
    keyUrl: "https://openrouter.ai/keys",
    freeTier: "Modelos gratuitos disponíveis (sufixo :free)",
    openAICompatible: true,
    noKeyRequired: false
  },
  huggingface: {
    name: "Hugging Face",
    baseUrl: "https://api-inference.huggingface.co/models",
    defaultModel: "mistralai/Mistral-7B-Instruct-v0.3",
    models: [
      "mistralai/Mistral-7B-Instruct-v0.3",
      "meta-llama/Llama-3.2-3B-Instruct",
      "google/gemma-2-2b-it",
      "microsoft/Phi-3-mini-4k-instruct",
      "Qwen/Qwen2.5-7B-Instruct"
    ],
    keyUrl: "https://huggingface.co/settings/tokens",
    freeTier: "Gratuito com rate limiting (token opcional)",
    openAICompatible: false,
    noKeyRequired: true
  },
  together: {
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1/chat/completions",
    defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo-Free",
    models: [
      "meta-llama/Llama-3.3-70B-Instruct-Turbo-Free",
      "meta-llama/Llama-3.2-3B-Instruct-Turbo",
      "mistralai/Mistral-7B-Instruct-v0.3"
    ],
    keyUrl: "https://api.together.xyz/settings/api-keys",
    freeTier: "Créditos gratuitos para novos usuários",
    openAICompatible: true,
    noKeyRequired: false
  },
  gemini: {
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/models",
    defaultModel: "gemini-2.0-flash",
    models: [
      "gemini-2.0-flash",
      "gemini-1.5-flash",
      "gemini-1.5-pro"
    ],
    keyUrl: "https://aistudio.google.com/apikey",
    freeTier: "Gratuito com limite de requisições por minuto",
    openAICompatible: false,
    noKeyRequired: false
  },
  cohere: {
    name: "Cohere",
    baseUrl: "https://api.cohere.ai/v1/chat",
    defaultModel: "command-r",
    models: [
      "command-r",
      "command-r-plus",
      "command"
    ],
    keyUrl: "https://dashboard.cohere.com/api-keys",
    freeTier: "Gratuito com limite de requisições por mês",
    openAICompatible: false,
    noKeyRequired: false
  },
  mistral: {
    name: "Mistral AI",
    baseUrl: "https://api.mistral.ai/v1/chat/completions",
    defaultModel: "mistral-small-latest",
    models: [
      "mistral-small-latest",
      "mistral-medium-latest",
      "open-mistral-7b"
    ],
    keyUrl: "https://console.mistral.ai/api-keys",
    freeTier: "Gratuito com limite de requisições",
    openAICompatible: true,
    noKeyRequired: false
  },
  ollama: {
    name: "Ollama (Local)",
    baseUrl: "http://localhost:11434/v1/chat/completions",
    defaultModel: "llama3.2",
    models: [
      "llama3.2",
      "llama3.1",
      "mistral",
      "gemma2",
      "phi3",
      "qwen2.5"
    ],
    keyUrl: "https://ollama.com",
    freeTier: "100% gratuito - roda no seu dispositivo",
    openAICompatible: true,
    noKeyRequired: true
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
    return PROVIDERS[this.config.provider] || PROVIDERS.pollinations;
  }

  static getProviders(): Record<string, ProviderInfo> {
    return PROVIDERS;
  }

  async isAvailable(): Promise<boolean> {
    const provider = PROVIDERS[this.config.provider] || PROVIDERS.pollinations;
    if (provider.noKeyRequired) return true;
    if (this.config.provider === "ollama") {
      try {
        const response = await fetch("http://localhost:11434/api/tags", {
          method: "GET",
          signal: AbortSignal.timeout(3000)
        });
        return response.ok;
      } catch {
        return false;
      }
    }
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

    const provider = PROVIDERS[this.config.provider] || PROVIDERS.pollinations;

    if (this.config.provider === "pollinations") {
      return this.generatePollinations(messages, options.signal);
    }

    if (provider.openAICompatible) {
      return this.generateOpenAICompatible(messages, provider, options.signal);
    }

    if (this.config.provider === "gemini") {
      return this.generateGemini(messages, options.signal);
    }

    if (this.config.provider === "cohere") {
      return this.generateCohere(messages, options.signal);
    }

    if (this.config.provider === "huggingface") {
      return this.generateHuggingFace(messages, options.signal);
    }

    throw new Error("Provedor não suportado.");
  }

  private async generateOpenAICompatible(
    messages: ChatMessage[],
    provider: ProviderInfo,
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const baseUrl = this.config.baseUrl || provider.baseUrl;
    const model = this.config.model || provider.defaultModel;

    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };

    if (this.config.apiKey) {
      headers["Authorization"] = `Bearer ${this.config.apiKey}`;
    }

    if (this.config.provider === "openrouter") {
      headers["HTTP-Referer"] = "https://github.com/Edrim2/Nexora-IA";
      headers["X-Title"] = "Nexora AI";
    }

    const response = await fetch(baseUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: messages.map(m => ({
          role: m.role,
          content: m.content
        })),
        temperature: 0.7,
        max_tokens: 1024
      }),
      signal
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData?.error?.message ||
        `O provedor respondeu com HTTP ${response.status}.`
      );
    }

    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content;

    if (!text?.trim()) {
      throw new Error("O provedor não retornou uma resposta válida.");
    }

    return {
      text: text.trim(),
      provider: "cloud",
      model: data.model || model
    };
  }

  private async generateGemini(
    messages: ChatMessage[],
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const model = this.config.model || PROVIDERS.gemini.defaultModel;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${this.config.apiKey}`;

    const contents = messages.map(m => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }]
    }));

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents }),
      signal
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData?.error?.message ||
        `Gemini respondeu com HTTP ${response.status}.`
      );
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!text?.trim()) {
      throw new Error("Gemini não retornou uma resposta válida.");
    }

    return {
      text: text.trim(),
      provider: "cloud",
      model
    };
  }

  private async generateCohere(
    messages: ChatMessage[],
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const model = this.config.model || PROVIDERS.cohere.defaultModel;

    const response = await fetch("https://api.cohere.ai/v1/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.config.apiKey}`
      },
      body: JSON.stringify({
        model,
        message: messages[messages.length - 1]?.content || "",
        chat_history: messages.slice(0, -1).map(m => ({
          role: m.role === "assistant" ? "CHATBOT" : "USER",
          message: m.content
        }))
      }),
      signal
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData?.message ||
        `Cohere respondeu com HTTP ${response.status}.`
      );
    }

    const data = await response.json();
    const text = data?.text;

    if (!text?.trim()) {
      throw new Error("Cohere não retornou uma resposta válida.");
    }

    return {
      text: text.trim(),
      provider: "cloud",
      model
    };
  }

  private async generateHuggingFace(
    messages: ChatMessage[],
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const model = this.config.model || PROVIDERS.huggingface.defaultModel;
    const url = `https://api-inference.huggingface.co/models/${model}`;

    const prompt = messages
      .map(m => {
        if (m.role === "system") return `System: ${m.content}`;
        if (m.role === "user") return `User: ${m.content}`;
        return `Assistant: ${m.content}`;
      })
      .join("\n") + "\nAssistant:";

    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.config.apiKey ? { "Authorization": `Bearer ${this.config.apiKey}` } : {})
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

      if (response.status === 503) {
        const errorData = await response.json().catch(() => ({}));
        const waitTime = errorData?.estimated_time || 20;
        if (attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, Math.min(waitTime * 1000, 30000)));
          continue;
        }
        throw new Error("O modelo está carregando. Tente novamente em alguns segundos.");
      }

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
      } else if (data?.error) {
        throw new Error(data.error);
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

    throw new Error("Falha ao obter resposta do Hugging Face.");
  }

  private async generatePollinations(
    messages: ChatMessage[],
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const model = this.config.model || PROVIDERS.pollinations.defaultModel;

    const prompt = messages
      .map(m => {
        if (m.role === "system") return `System: ${m.content}`;
        if (m.role === "user") return `User: ${m.content}`;
        return `Assistant: ${m.content}`;
      })
      .join("\n") + "\nAssistant:";

    const url = `https://text.pollinations.ai/${encodeURIComponent(prompt)}?model=${model}`;

    const response = await fetch(url, {
      method: "GET",
      signal
    });

    if (!response.ok) {
      throw new Error(
        `Pollinations respondeu com HTTP ${response.status}.`
      );
    }

    const text = await response.text();

    if (!text?.trim()) {
      throw new Error("Pollinations não retornou uma resposta válida.");
    }

    return {
      text: text.trim(),
      provider: "cloud",
      model
    };
  }
}
