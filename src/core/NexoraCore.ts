/**
 * NEXORA CORE (pilar 7 da proposta).
 *
 * Ponto único que:
 *  - registra e roteia os provedores de IA (NEXORA próprio, Copilot e servidor próprio);
 *  - mantém o catálogo dos módulos da plataforma e o estado real de cada um;
 *  - nunca simula resposta: sem motor disponível, lança `EngineUnavailableError`.
 *
 * Não inventa provedor, não usa serviço pago e não guarda segredos.
 */
import { createDefaultRegistry, type ProviderRegistry } from "../ai/ProviderRegistry.ts";
import { AutoProviderEngine } from "../ai/AutoProviderEngine.ts";
import {
  EngineUnavailableError,
  type ChatMessage,
  type EngineMode,
  type GenerateEvent,
  type GenerateResult,
  type PermissionDecision,
  type PermissionRequestView
} from "../ai/types.ts";

/**
 * present  = código existe; não verificado de ponta a ponta neste ambiente.
 * partial  = existe, mas com lacunas em relação à proposta.
 * cli-only = existe apenas fora do app (CLI em agent/).
 */
export type ModuleStatus = "present" | "partial" | "cli-only";

export interface ModuleDescriptor {
  id: string;
  pillar: number;
  label: string;
  status: ModuleStatus;
  note: string;
}

export const NEXORA_MODULES: readonly ModuleDescriptor[] = [
  { id: "chat", pillar: 1, label: "NEXORA CHAT", status: "present",
    note: "Conversa com o provedor selecionado (NEXORA próprio por padrão)." },
  { id: "dev-intelligence", pillar: 2, label: "NEXORA DEV INTELLIGENCE", status: "present",
    note: "Análise de repositório, correção, testes e GitHub connector; com testes unitários." },
  { id: "studio", pillar: 3, label: "NEXORA STUDIO", status: "present",
    note: "Gerenciador de projetos e chat de programação." },
  { id: "research", pillar: 4, label: "NEXORA RESEARCH", status: "partial",
    note: "Caderno e fontes; busca web depende de SearXNG configurado." },
  { id: "tools", pillar: 5, label: "NEXORA TOOLS", status: "present",
    note: "Diagnóstico, diff, JSON, scanner de segredos e backup." },
  { id: "dev-agent", pillar: 6, label: "NEXORA DEV AGENT", status: "cli-only",
    note: "CLI em agent/; ainda não conectado ao app." },
  { id: "core", pillar: 7, label: "NEXORA CORE", status: "partial",
    note: "Registro de motores e módulos; sem runtime embarcado completo." }
];

export interface EngineSnapshot {
  id: string;
  label: string;
  kind: "local" | "cloud" | "custom";
  offline: boolean;
  available: boolean;
}

export interface GenerateOptionsInput {
  history?: ChatMessage[];
  signal?: AbortSignal;
  maxTokens?: number;
  temperature?: number;
  systemPrompt?: string;
  requestId?: string;
  model?: string;
  onEvent?: (event: GenerateEvent) => void;
  onToken?: (delta: string) => void;
  requestPermission?: (request: PermissionRequestView) => Promise<PermissionDecision>;
}


export class NexoraCore {
  readonly modules: readonly ModuleDescriptor[] = NEXORA_MODULES;
  private readonly registry: ProviderRegistry;

  constructor(registry: ProviderRegistry) {
    this.registry = registry;
  }

  /** Id do provedor atualmente selecionado como padrão. */
  getDefaultProviderId(): string {
    return this.registry.getDefault()?.id ?? "nexora";
  }

  /** Provedores registrados e seus estados reais de disponibilidade. */
  async listEngines(): Promise<EngineSnapshot[]> {
    return Promise.all(
      this.registry.list().map(async provider => ({
        id: provider.id,
        label: provider.label,
        kind: provider.kind,
        offline: provider.offline,
        available: await provider.engine.isAvailable().catch(() => false)
      }))
    );
  }

  /**
   * Roteia a geração conforme o modo:
   *  - `auto`: provedor selecionado primeiro, depois fallback real entre os disponíveis;
   *  - id de provedor (`nexora`, `copilot`, `custom`): somente aquele provedor;
   *  - `cloud`/`local` (compatibilidade): provedor selecionado como padrão.
   *
   * Não existe mais motor local no dispositivo.
   */
  async generate(
    prompt: string,
    options: GenerateOptionsInput = {},
    // Aceita também o id de um provedor registrado (ex.: "opencode").
    mode: EngineMode | (string & {}) = "auto"
  ): Promise<GenerateResult> {
    const clean = prompt.trim();
    if (!clean) throw new Error("Digite uma mensagem antes de enviar.");
    if (options.signal?.aborted) throw new DOMException("Operação cancelada.", "AbortError");

    const generateOptions = {
      history: options.history ?? [],
      signal: options.signal,
      maxTokens: options.maxTokens,
      temperature: options.temperature,
      systemPrompt: options.systemPrompt,
      requestId: options.requestId,
      model: options.model,
      onEvent: options.onEvent,
      onToken: options.onToken,
      requestPermission: options.requestPermission
    };

    if (mode === "auto") {
      return new AutoProviderEngine(this.registry).generate(clean, generateOptions);
    }

    const targetId = mode === "cloud" || mode === "local" || !this.registry.has(mode)
      ? this.getDefaultProviderId()
      : mode;
    const provider = this.registry.get(targetId);
    if (!provider) throw new EngineUnavailableError(targetId);

    if (!(await provider.engine.isAvailable())) {
      throw new EngineUnavailableError(provider.id);
    }

    return provider.engine.generate(clean, generateOptions);
  }

  /** Modelos disponíveis no provedor padrão (ou no informado). */
  async listModels(providerId?: string): Promise<string[]> {
    const provider = providerId
      ? this.registry.get(providerId)
      : this.registry.getDefault();
    if (!provider) return [];
    const listModels = (provider.engine as { listModels?: (options?: { signal?: AbortSignal }) => Promise<string[]> }).listModels;
    if (!listModels) return [];
    return listModels({}).catch(() => []);
  }
}

/** Monta o Core com o provedor NEXORA (padrão), Copilot e servidor próprio opcionais. */
export function createNexoraCore(options: {
  provider?: string;
  nexoraBaseUrl?: string;
  nexoraApiKey?: string;
  nexoraModel?: string;
  copilotToken?: string;
  copilotModel?: string;
  cloudBaseUrl?: string;
  cloudModel?: string;
  cloudApiKey?: string;
  opencodeBaseUrl?: string;
  opencodeToken?: string;
  opencodeUsername?: string;
  opencodeDirectory?: string;
  opencodeModel?: string;
} = {}): NexoraCore {
  return new NexoraCore(createDefaultRegistry(options));
}
