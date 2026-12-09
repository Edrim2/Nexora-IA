/**
 * NEXORA CORE (pilar 7 da proposta).
 *
 * Ponto único que:
 *  - registra e roteia os motores de IA (local `llama.cpp`, remoto opcional, fallback automático);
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
  type GenerateResult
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
    note: "Conversa com o motor local (llama.cpp em 127.0.0.1:9931)." },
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
}

/** Id do provedor remoto registrado por `createDefaultRegistry` quando há URL configurada. */
const REMOTE_ID = "nexora-core";
const COPILOT_ID = "copilot";

export class NexoraCore {
  readonly modules: readonly ModuleDescriptor[] = NEXORA_MODULES;
  private readonly registry: ProviderRegistry;

  constructor(registry: ProviderRegistry) {
    this.registry = registry;
  }

  /** Estado real de cada motor registrado. */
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
   *  - local: somente `llama.cpp` local;
   *  - cloud: somente o servidor próprio configurado;
   *  - auto:  local primeiro, depois o remoto, se configurado.
   */
  async generate(
    prompt: string,
    options: GenerateOptionsInput = {},
    mode: EngineMode = "local"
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
      model: options.model
    };

    if (mode === "auto") {
      return new AutoProviderEngine(this.registry).generate(clean, generateOptions);
    }

    let cloudId: string = REMOTE_ID;
    if (mode === "cloud" && this.registry.has(COPILOT_ID)) {
      const copilotProvider = this.registry.get(COPILOT_ID);
      const copilotAvailable = copilotProvider
        ? await copilotProvider.engine.isAvailable().catch(() => false)
        : false;
      if (copilotAvailable) cloudId = COPILOT_ID;
    }

    const targetId = mode === "cloud" ? cloudId : "local";
    const provider = this.registry.get(targetId);
    if (!provider) throw new EngineUnavailableError(mode);

    if (!(await provider.engine.isAvailable())) {
      throw new EngineUnavailableError(mode);
    }

    return provider.engine.generate(clean, generateOptions);
  }

  /** Modelos disponíveis no provedor padrão (ou no informado). */
  async listModels(): Promise<string[]> {
    const def = this.registry.getDefault();
    const provider = def ? this.registry.get(def.id) : undefined;
    if (!provider) return [];
    const listModels = (provider.engine as { listModels?: (options?: { signal?: AbortSignal }) => Promise<string[]> }).listModels;
    if (!listModels) return [];
    return listModels({}).catch(() => []);
  }
}

/** Monta o Core com o provedor padrão (GitHub Copilot quando há token) e, opcionalmente, um servidor local. */
export function createNexoraCore(options: {
  localBaseUrl?: string;
  cloudBaseUrl?: string;
  copilotToken?: string;
} = {}): NexoraCore {
  return new NexoraCore(createDefaultRegistry({
    localBaseUrl: options.localBaseUrl,
    cloudBaseUrl: options.cloudBaseUrl,
    copilotToken: options.copilotToken
  }));
}
