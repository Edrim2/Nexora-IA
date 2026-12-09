import { CloudEngine } from "./CloudEngine.ts";
import { CopilotEngine } from "./CopilotEngine.ts";
import { LocalEngine } from "./LocalEngine.ts";
import type { AIEngine } from "./types.ts";

/**
 * Registro de provedores de IA.
 *
 * Objetivo: permitir adicionar provedores sem reescrever o app, mas sem
 * exigir troca constante de provedores. O padrão é sempre o motor local
 * (`llama.cpp`), gratuito e offline. Provedores remotos são opcionais,
 * exigem configuração explícita do usuário e nunca são usados sem que
 * o modo `cloud`/`auto` seja escolhido. Nenhum provedor pago é embutido.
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

  constructor(defaultId = "local") {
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

export function createDefaultRegistry(options: {
  localBaseUrl?: string;
  cloudBaseUrl?: string;
  copilotToken?: string;
  defaultId?: string;
} = {}): ProviderRegistry {
  const copilotToken = options.copilotToken;
  const defaultId = options.defaultId ?? (copilotToken ? "copilot" : "local");
  const registry = new ProviderRegistry(defaultId);

  // Provedor GitHub Copilot (GitHub Models) — padrão quando há token configurado.
  if (copilotToken) {
    registry.register({
      id: "copilot",
      label: "GitHub Copilot",
      kind: "cloud",
      cost: "free",
      offline: false,
      engine: new CopilotEngine({ token: copilotToken })
    });
  }

  registry.register({
    id: "local",
    label: "Local · llama.cpp",
    kind: "local",
    cost: "free",
    offline: true,
    engine: new LocalEngine({ baseUrl: options.localBaseUrl })
  });

  // Provedor remoto opcional. Só funciona se o usuário configurar uma URL
  // de um NEXORA Core / servidor OpenAI-compatible próprio. Nada pago embutido.
  if (options.cloudBaseUrl) {
    registry.register({
      id: "nexora-core",
      label: "NEXORA Core (próprio servidor)",
      kind: "cloud",
      cost: "free",
      offline: false,
      engine: new CloudEngine({ baseUrl: options.cloudBaseUrl })
    });
  }

  return registry;
}
