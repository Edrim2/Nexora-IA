/**
 * Roteamento de modelos por papel.
 *
 * Planejador, executor e revisor podem usar provedores/modelos diferentes;
 * vazio significa "herda o provedor/modelo padrão das Configurações".
 * Se o papel escolhido falhar, cai no fallback REAL (`auto`), nunca em resposta
 * simulada.
 */
import type { NexoraCore } from "../core/NexoraCore.ts";
import type { AiProviderId, AiSettings } from "./aiSettings.ts";
import { getModelForProvider } from "./aiSettings.ts";
import type { ChatImageAttachment, ChatMessage, GenerateEvent, PermissionDecision, PermissionRequestView } from "./types.ts";

export type AiRole = "chat" | "plan" | "coder" | "reviewer";

export interface RoleRouting {
  planProvider: AiProviderId | "";
  planModel: string;
  coderProvider: AiProviderId | "";
  coderModel: string;
  reviewerProvider: AiProviderId | "";
  reviewerModel: string;
}

export const DEFAULT_ROLE_ROUTING: RoleRouting = {
  planProvider: "",
  planModel: "",
  coderProvider: "",
  coderModel: "",
  reviewerProvider: "",
  reviewerModel: ""
};

const PROVIDERS: ReadonlySet<string> = new Set(["nexora", "copilot", "custom", "opencode"]);

export function normalizeRoleRouting(input: Partial<Record<keyof RoleRouting, unknown>> = {}): RoleRouting {
  const provider = (value: unknown): AiProviderId | "" =>
    typeof value === "string" && PROVIDERS.has(value) ? value as AiProviderId : "";
  const model = (value: unknown): string =>
    typeof value === "string" ? value.trim().slice(0, 200) : "";

  return {
    planProvider: provider(input.planProvider),
    planModel: model(input.planModel),
    coderProvider: provider(input.coderProvider),
    coderModel: model(input.coderModel),
    reviewerProvider: provider(input.reviewerProvider),
    reviewerModel: model(input.reviewerModel)
  };
}

export interface RoleGenerationOptions {
  history?: ChatMessage[];
  signal?: AbortSignal;
  /** Imagens do turno atual, repassadas ao provedor com visão. */
  images?: ChatImageAttachment[];
  maxTokens?: number;
  temperature?: number;
  systemPrompt?: string;
  onEvent?: (event: GenerateEvent) => void;
  onToken?: (delta: string) => void;
  requestPermission?: (request: PermissionRequestView) => Promise<PermissionDecision>;
}

export interface RoleRoute {
  provider: AiProviderId;
  model: string;
  maxTokens?: number;
  temperature: number;
}

export function resolveRoleRoute(settings: AiSettings, role: AiRole): RoleRoute {
  if (role === "chat") {
    return {
      provider: settings.provider,
      model: getModelForProvider(settings),
      temperature: 0.7
    };
  }

  const prefix = role === "plan" ? "plan" : role === "coder" ? "coder" : "reviewer";
  const provider = (settings.roles[`${prefix}Provider`] || settings.provider) as AiProviderId;
  const ownModel = settings.roles[`${prefix}Model`];
  const model = ownModel || getModelForProvider(settings, provider);

  if (role === "plan") return { provider, model, maxTokens: settings.budgets.planMaxTokens, temperature: 0.3 };
  if (role === "coder") return { provider, model, maxTokens: settings.budgets.codeMaxTokens, temperature: 0.2 };
  return { provider, model, maxTokens: settings.budgets.reviewMaxTokens, temperature: 0.1 };
}

export async function generateForRole(
  core: NexoraCore,
  settings: AiSettings,
  role: AiRole,
  prompt: string,
  options: RoleGenerationOptions = {}
): Promise<string> {
  const route = resolveRoleRoute(settings, role);
  const base = {
    history: options.history ?? [],
    signal: options.signal,
    images: options.images,
    maxTokens: options.maxTokens ?? route.maxTokens,
    temperature: options.temperature ?? route.temperature,
    systemPrompt: options.systemPrompt,
    onEvent: options.onEvent,
    onToken: options.onToken,
    requestPermission: options.requestPermission
  };

  try {
    const result = await core.generate(prompt, { ...base, model: route.model }, route.provider);
    return result.text;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (route.provider === settings.provider) throw error;
    // Papel aponta para outro provedor indisponível: usa o fallback real.
    const result = await core.generate(prompt, base, "auto");
    return result.text;
  }
}
