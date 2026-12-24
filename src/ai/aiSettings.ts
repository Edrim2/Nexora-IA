import { createDefaultRegistry } from "./ProviderRegistry.ts";
import {
  NEXORA_DEFAULT_BASE_URL,
  NEXORA_DEFAULT_MODEL,
  NEXORA_PROVIDER_ID
} from "./NexoraEngine.ts";
import { COPILOT_DEFAULT_MODEL } from "./CopilotEngine.ts";
import { OPENCODE_DEFAULT_BASE_URL } from "./OpenCodeEngine.ts";
import { NexoraCore } from "../core/NexoraCore.ts";
import { reportStorageError } from "../app/storageEvents.ts";
import { normalizeTokenBudgets, TOKEN_BUDGET_DEFAULTS, type TokenBudgets } from "../runtime/tokenBudget.ts";
import { DEFAULT_ROLE_ROUTING, normalizeRoleRouting, type RoleRouting } from "./roleRouting.ts";
import type { GenerateOptions, GenerateResult } from "./types.ts";

export type AiProviderId = "nexora" | "copilot" | "custom" | "opencode";

export const AI_SETTINGS_KEY = "nexora.ai.settings.v1";
export const AI_SETTINGS_EVENT = "nexora:ai-settings";

export const AI_PROVIDER_OPTIONS: ReadonlyArray<{
  id: AiProviderId;
  label: string;
  description: string;
}> = [
  {
    id: "nexora",
    label: "NEXORA (próprio)",
    description: "Provedor e modelo próprios da NEXORA. Requer endpoint e chave."
  },
  {
    id: "copilot",
    label: "GitHub Copilot",
    description: "API do GitHub Copilot via token do GitHub com acesso ao Copilot."
  },
  {
    id: "custom",
    label: "Servidor próprio",
    description: "Qualquer servidor compatível com o contrato /api/chat."
  },
  {
    id: "opencode",
    label: "OpenCode (agente)",
    description: "Agente completo do OpenCode via servidor HTTP (ferramentas próprias)."
  }
];

export interface AiSettings {
  provider: AiProviderId;
  nexoraBaseUrl: string;
  nexoraApiKey: string;
  nexoraModel: string;
  copilotToken: string;
  copilotModel: string;
  customBaseUrl: string;
  customApiKey: string;
  customModel: string;
  opencodeBaseUrl: string;
  opencodeToken: string;
  opencodeUsername: string;
  opencodeDirectory: string;
  opencodeModel: string;
  /** Token do GitHub usado pela autonomia (importar/enviar repositórios). */
  githubToken: string;
  /** Permite a IA executar comandos no terminal Linux sem confirmação manual. */
  terminalAutonomy: boolean;
  /** Orçamento de raciocínio (planos, código, revisão, contexto). */
  budgets: TokenBudgets;
  /** Modelo/provedor por papel (vazio = herda o padrão). */
  roles: RoleRouting;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: "nexora",
  nexoraBaseUrl: NEXORA_DEFAULT_BASE_URL,
  nexoraApiKey: "",
  nexoraModel: NEXORA_DEFAULT_MODEL,
  copilotToken: "",
  copilotModel: COPILOT_DEFAULT_MODEL,
  customBaseUrl: "",
  customApiKey: "",
  customModel: NEXORA_DEFAULT_MODEL,
  opencodeBaseUrl: OPENCODE_DEFAULT_BASE_URL,
  opencodeToken: "",
  opencodeUsername: "",
  opencodeDirectory: "",
  opencodeModel: "",
  githubToken: "",
  terminalAutonomy: true,
  budgets: { ...TOKEN_BUDGET_DEFAULTS },
  roles: { ...DEFAULT_ROLE_ROUTING }
};

function clean(value: unknown, fallback: string): string {
  return typeof value === "string" ? value.trim() : fallback;
}

const LEGACY_COPILOT_PREFIXES = [
  "openai/",
  "anthropic/",
  "meta/",
  "microsoft/",
  "mistralai/",
  "xai/",
  "deepseek/",
  "cohere/"
];

/** O antigo GitHub Models usava ids com namespace (`openai/gpt-4o`); o Copilot usa o id puro. */
function normalizeCopilotModel(value: unknown): string {
  const cleaned = clean(value, "");
  if (!cleaned) return DEFAULT_AI_SETTINGS.copilotModel;
  const lower = cleaned.toLowerCase();
  for (const prefix of LEGACY_COPILOT_PREFIXES) {
    if (lower.startsWith(prefix)) {
      const rest = cleaned.slice(prefix.length).trim();
      if (rest) return rest;
    }
  }
  return cleaned;
}

export function normalizeAiSettings(input: Partial<Record<keyof AiSettings, unknown>> = {}): AiSettings {
  const provider = input.provider === "copilot" || input.provider === "custom" ||
    input.provider === "opencode" || input.provider === "nexora"
    ? input.provider
    : DEFAULT_AI_SETTINGS.provider;

  return {
    provider,
    nexoraBaseUrl: clean(input.nexoraBaseUrl, DEFAULT_AI_SETTINGS.nexoraBaseUrl) || DEFAULT_AI_SETTINGS.nexoraBaseUrl,
    nexoraApiKey: clean(input.nexoraApiKey, ""),
    nexoraModel: clean(input.nexoraModel, "") || NEXORA_DEFAULT_MODEL,
    copilotToken: clean(input.copilotToken, ""),
    copilotModel: normalizeCopilotModel(input.copilotModel),
    customBaseUrl: clean(input.customBaseUrl, ""),
    customApiKey: clean(input.customApiKey, ""),
    customModel: clean(input.customModel, "") || NEXORA_DEFAULT_MODEL,
    opencodeBaseUrl: clean(input.opencodeBaseUrl, DEFAULT_AI_SETTINGS.opencodeBaseUrl) || DEFAULT_AI_SETTINGS.opencodeBaseUrl,
    opencodeToken: clean(input.opencodeToken, ""),
    opencodeUsername: clean(input.opencodeUsername, ""),
    opencodeDirectory: clean(input.opencodeDirectory, ""),
    opencodeModel: clean(input.opencodeModel, ""),
    githubToken: clean(input.githubToken, ""),
    terminalAutonomy: typeof input.terminalAutonomy === "boolean"
      ? input.terminalAutonomy
      : DEFAULT_AI_SETTINGS.terminalAutonomy,
    budgets: normalizeTokenBudgets(
      input.budgets && typeof input.budgets === "object"
        ? input.budgets as Partial<Record<keyof TokenBudgets, unknown>>
        : {}
    ),
    roles: normalizeRoleRouting(
      input.roles && typeof input.roles === "object"
        ? input.roles as Partial<Record<keyof RoleRouting, unknown>>
        : {}
    )
  };
}

export function getModelForProvider(settings: AiSettings, provider: AiProviderId = settings.provider): string {
  if (provider === "copilot") return settings.copilotModel;
  if (provider === "custom") return settings.customModel;
  if (provider === "opencode") return settings.opencodeModel || "agente OpenCode";
  return settings.nexoraModel;
}

export function withModelForProvider(
  settings: AiSettings,
  provider: AiProviderId,
  model: string
): AiSettings {
  const value = model.trim();
  if (provider === "copilot") return { ...settings, copilotModel: normalizeCopilotModel(value) };
  if (provider === "custom") return { ...settings, customModel: value || DEFAULT_AI_SETTINGS.customModel };
  if (provider === "opencode") return { ...settings, opencodeModel: value };
  return { ...settings, nexoraModel: value || NEXORA_DEFAULT_MODEL };
}

function storageAvailable(): boolean {
  try {
    return typeof localStorage !== "undefined";
  } catch {
    return false;
  }
}

export function loadAiSettings(): AiSettings {
  if (!storageAvailable()) return { ...DEFAULT_AI_SETTINGS };

  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    let parsed: Record<string, unknown> = {};
    if (raw) {
      const value = JSON.parse(raw) as unknown;
      if (value && typeof value === "object") parsed = value as Record<string, unknown>;
    }

    // Migração do token antigo salvo antes das Configurações de IA.
    const legacyCopilotToken = localStorage.getItem("nexora.copilot.token");
    if (!parsed.copilotToken && legacyCopilotToken) {
      parsed = { ...parsed, copilotToken: legacyCopilotToken };
    }

    return normalizeAiSettings(parsed);
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function saveAiSettings(input: Partial<Record<keyof AiSettings, unknown>>): AiSettings {
  const current = loadAiSettings();
  const normalized = normalizeAiSettings({
    ...current,
    ...input,
    budgets: { ...current.budgets, ...(input.budgets as Partial<Record<keyof TokenBudgets, unknown>> ?? {}) },
    roles: { ...current.roles, ...(input.roles as Partial<Record<keyof RoleRouting, unknown>> ?? {}) }
  });

  if (storageAvailable()) {
    try {
      localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(normalized));
    } catch {
      /* armazenamento indisponível: mantém em memória via evento */
      reportStorageError("Não foi possível salvar as configurações de IA (armazenamento cheio).");
    }
  }

  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent(AI_SETTINGS_EVENT, { detail: normalized }));
    }
  } catch {
    /* noop */
  }

  return normalized;
}

export function subscribeAiSettings(listener: (settings: AiSettings) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => listener(loadAiSettings());
  window.addEventListener(AI_SETTINGS_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(AI_SETTINGS_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function createConfiguredCore(settings: AiSettings = loadAiSettings()): NexoraCore {
  return new NexoraCore(createDefaultRegistry({
    provider: settings.provider,
    nexoraBaseUrl: settings.nexoraBaseUrl,
    nexoraApiKey: settings.nexoraApiKey,
    nexoraModel: settings.nexoraModel,
    copilotToken: settings.copilotToken,
    copilotModel: settings.copilotModel,
    cloudBaseUrl: settings.customBaseUrl,
    cloudModel: settings.customModel,
    cloudApiKey: settings.customApiKey,
    opencodeBaseUrl: settings.opencodeBaseUrl,
    opencodeToken: settings.opencodeToken,
    opencodeUsername: settings.opencodeUsername,
    opencodeDirectory: settings.opencodeDirectory,
    opencodeModel: settings.opencodeModel
  }));
}

let cachedSettingsJson = "";
let cachedCore: NexoraCore | null = null;

/** Core com o provedor/modelo selecionados atualmente nas Configurações. */
export function getAiCore(): NexoraCore {
  const settings = loadAiSettings();
  const json = JSON.stringify(settings);
  if (!cachedCore || json !== cachedSettingsJson) {
    cachedCore = createConfiguredCore(settings);
    cachedSettingsJson = json;
  }
  return cachedCore;
}

/** Executa uma geração usando o provedor selecionado (com fallback real). */
export async function generateWithAi(
  prompt: string,
  options: Partial<GenerateOptions> = {}
): Promise<GenerateResult> {
  return getAiCore().generate(
    prompt,
    { ...options, history: options.history ?? [] },
    "auto"
  );
}

export function activeProviderId(settings: AiSettings = loadAiSettings()): string {
  return settings.provider || NEXORA_PROVIDER_ID;
}
