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
    baseUrl: "https://text.pollinations.ai/openai/v1/chat/completions",
    defaultModel: "deepseek",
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
    openAICompatible: true,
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
    freeTier: "Modelos gratuitos disponíveis",
    openAICompatible: true,
    noKeyRequired: false
  },
  together: {
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1/chat/completions",
    defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    models: [
      "meta-llama/Llama-3.3-70B-Instruct-Turbo",
      "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
      "mistralai/Mixtral-8x7B-Instruct-v0.1"
    ],
    keyUrl: "https://api.together.xyz/settings/api-keys",
    freeTier: "Créditos gratuitos iniciais",
    openAICompatible: true,
    noKeyRequired: false
  },
  huggingface: {
    name: "Hugging Face",
    baseUrl: "https://api-inference.huggingface.co/models",
    defaultModel: "meta-llama/Llama-3.3-70B-Instruct",
    models: [
      "meta-llama/Llama-3.3-70B-Instruct",
      "mistralai/Mistral-7B-Instruct-v0.3",
      "microsoft/Phi-3.5-mini-instruct"
    ],
    keyUrl: "https://huggingface.co/settings/tokens",
    freeTier: "Uso gratuito com limites",
    openAICompatible: false,
    noKeyRequired: false
  },
  custom: {
    name: "Servidor local (Ollama/celular antigo)",
    baseUrl: "",
    defaultModel: "phi3:mini",
    models: ["phi3:mini", "llama3.2:1b", "qwen2.5:0.5b"],
    keyUrl: "",
    freeTier: "Roda no seu próprio servidor/celular antigo",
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

  updateConfig(config: FreeAIConfig): void {
    this.config = config;
  }

  static getProviders(): Record<string, ProviderInfo> {
    return PROVIDERS;
  }

  async isAvailable(): Promise<boolean> {
    const provider = PROVIDERS[this.config.provider];
    if (!provider) return false;
    if (this.config.provider === "custom") {
      return (this.config.baseUrl || "").length > 0;
    }
    if (provider.noKeyRequired) return true;
    return this.config.apiKey.length > 0;
  }

  async generate(
    prompt: string,
    options: GenerateOptions
  ): Promise<GenerateResult> {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      throw new Error("Digite uma mensagem.");
    }

    const provider = PROVIDERS[this.config.provider];
    if (!provider) {
      throw new Error("Provedor inválido.");
    }

    if (!provider.noKeyRequired && !this.config.apiKey) {
      throw new Error("Configure a chave de API nas configurações.");
    }

    const systemPrompt: ChatMessage = {
      role: "system",
      content: "Você é um assistente de programação especializado. Sempre responda em português. Ao fornecer código, use blocos de código com a linguagem (```python, ```javascript, etc.), inclua comentários explicativos e forneça código completo e funcional. Seja conciso mas completo. Para perguntas de código, priorize soluções práticas e corretas."
    };

    const messages: ChatMessage[] = [
      systemPrompt,
      ...options.history,
      { role: "user", content: cleanPrompt }
    ];

    if (provider.openAICompatible) {
      return this.generateOpenAICompatible(messages, provider, options.signal);
    }

    if (this.config.provider === "pollinations") {
      return this.generatePollinations(messages, options.signal);
    }

    if (this.config.provider === "huggingface") {
      return this.generateHuggingFace(messages, options.signal);
    }

    throw new Error("Provedor não implementado.");
  }

  private async generateOpenAICompatible(
    messages: ChatMessage[],
    provider: ProviderInfo,
    signal?: AbortSignal
  ): Promise<GenerateResult> {
    const model = this.config.model || provider.defaultModel;

    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };
    if (this.config.apiKey) {
      headers["Authorization"] = `Bearer ${this.config.apiKey}`;
    }

    const baseUrl = this.config.provider === "custom" && this.config.baseUrl
      ? this.config.baseUrl.replace(/\/+$/, "")
      : provider.baseUrl;
    const response = await fetch(baseUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.7,
        max_tokens: 2048
      }),
      signal
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(
        error?.error?.message || `Provedor respondeu com HTTP ${response.status}.`
      );
    }

    const data = await response.json();
    const text = data.choices?.[0]?.message?.content;

    if (!text?.trim()) {
      throw new Error("Provedor não retornou resposta válida.");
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
    const url = `${PROVIDERS.huggingface.baseUrl}/${model}`;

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
          temperature: 0.7
        }
      }),
      signal
    });

    if (!response.ok) {
      throw new Error(`Hugging Face respondeu com HTTP ${response.status}.`);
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
