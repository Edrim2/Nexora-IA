import { CloudEngine } from "./CloudEngine.ts";
import { OpenCodeEngine } from "./OpenCodeEngine.ts";
import { CopilotEngine } from "./CopilotEngine.ts";
import {
  NEXORA_DEFAULT_BASE_URL,
  NEXORA_DEFAULT_MODEL,
  NEXORA_PROVIDER_ID,
  NexoraEngine
} from "./NexoraEngine.ts";
import type { AIEngine } from "./types.ts";

/**
 * Registro de provedores de IA da NEXORA.
 *
 * Provedores embutidos:
 *  - `nexora`  — provedor próprio da NEXORA (padrão), com modelo próprio `nexora-1`;
 *  - `copilot` — GitHub Copilot (opcional, requer token com acesso ao Copilot);
 *  - `custom`  — servidor próprio compatível com `/api/chat` (opcional, requer URL).
 *
 * O antigo motor local (`llama.cpp` em 127.0.0.1:9931) foi removido do app:
 * travava e era lento demais no dispositivo.
 */
export interface ProviderDescriptor {
  id: string;
  label: string;
  kind: "local" | "cloud" | "custom";
  /** Custo real. Todos os provedores embutidos são gratuitos. */
  cost: "free";
  /** `true` se não precisa de serviço externo. */
  offline: boolean;
  engine: AIEngine;
}

export class ProviderRegistry {
  private providers = new Map<string, ProviderDescriptor>();
  private defaultId: string;

  constructor(defaultId = NEXORA_PROVIDER_ID) {
    this.defaultId = defaultId;
  }

  register(descriptor: ProviderDescriptor): this {
    this.providers.set(descriptor.id, descriptor);
    return this;
  }

  unregister(id: string): boolean {
    if (id === this.defaultId) return false;
    return this.providers.delete(id);
  }

  list(): ProviderDescriptor[] {
    return [...this.providers.values()];
  }

  get(id: string): ProviderDescriptor | undefined {
    return this.providers.get(id);
  }

  has(id: string): boolean {
    return this.providers.has(id);
  }

  setDefault(id: string): void {
    if (!this.providers.has(id)) throw new Error(`Provedor desconhecido: ${id}`);
    this.defaultId = id;
  }

  getDefault(): ProviderDescriptor | undefined {
    return this.providers.get(this.defaultId);
  }

  async available(): Promise<ProviderDescriptor[]> {
    const list = this.list();
    const checks = await Promise.all(
      list.map(async provider => ({
        provider,
        available: await provider.engine.isAvailable().catch(() => false)
      }))
    );
    return checks.filter(check => check.available).map(check => check.provider);
  }
}

export interface DefaultRegistryOptions {
  /** Provedor selecionado nas Configurações (fica primeiro no fallback). */
  provider?: string;
  /** Endpoint/base URL do provedor NEXORA. */
  nexoraBaseUrl?: string;
  /** Chave de API do provedor NEXORA. */
  nexoraApiKey?: string;
  /** Modelo próprio da NEXORA (padrão `nexora-1`). */
  nexoraModel?: string;
  /** Token do GitHub para o provedor GitHub Copilot. */
  copilotToken?: string;
  /** Modelo do GitHub Copilot (padrão `gpt-4o`). */
  copilotModel?: string;
  /** URL de um servidor próprio (`/api/chat`). */
  cloudBaseUrl?: string;
  cloudModel?: string;
  cloudApiKey?: string;
  /** Servidor do OpenCode (agente). */
  opencodeBaseUrl?: string;
  opencodeToken?: string;
  opencodeUsername?: string;
  opencodeDirectory?: string;
  opencodeModel?: string;
  /** Alias legado. */
  defaultId?: string;
}

export function createDefaultRegistry(options: DefaultRegistryOptions = {}): ProviderRegistry {
  const selected = options.provider ?? options.defaultId ?? NEXORA_PROVIDER_ID;

  const providers: ProviderDescriptor[] = [
    {
      id: NEXORA_PROVIDER_ID,
      label: "NEXORA (provedor próprio)",
      kind: "custom",
      cost: "free",
      offline: false,
      engine: new NexoraEngine({
        baseUrl: options.nexoraBaseUrl ?? NEXORA_DEFAULT_BASE_URL,
        apiKey: options.nexoraApiKey,
        model: options.nexoraModel ?? NEXORA_DEFAULT_MODEL
      })
    },
    {
      id: "copilot",
      label: "GitHub Copilot",
      kind: "cloud",
      cost: "free",
      offline: false,
      engine: new CopilotEngine({
        token: options.copilotToken,
        model: options.copilotModel
      })
    },
    {
      id: "custom",
      label: "Servidor próprio",
      kind: "cloud",
      cost: "free",
      offline: false,
      engine: new CloudEngine({
        baseUrl: options.cloudBaseUrl,
        model: options.cloudModel,
        apiKey: options.cloudApiKey
      })
    },
    {
      id: "opencode",
      label: "OpenCode (agente)",
      kind: "custom",
      cost: "free",
      offline: false,
      engine: new OpenCodeEngine({
        baseUrl: options.opencodeBaseUrl,
        token: options.opencodeToken,
        username: options.opencodeUsername,
        directory: options.opencodeDirectory,
        model: options.opencodeModel
      })
    }
  ];

  // O provedor escolhido nas Configurações fica primeiro; os demais continuam
  // disponíveis como fallback real no modo automático.
  const ordered = [
    ...providers.filter(provider => provider.id === selected),
    ...providers.filter(provider => provider.id !== selected)
  ];
  const defaultProvider = ordered[0]?.id ?? NEXORA_PROVIDER_ID;
  const registry = new ProviderRegistry(defaultProvider);
  for (const provider of ordered) registry.register(provider);

  return registry;
}
