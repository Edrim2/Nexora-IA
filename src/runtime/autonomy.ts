import type { AiSettings } from "../ai/aiSettings.ts";

/**
 * Configuração da autonomia da NEXORA.
 *
 * Guardo o que o usuário já autorizou (terminal, GitHub, modelo de IA) para que a
 * NEXORA possa agir sozinha em tarefas longas sem interromper o fluxo a cada passo.
 */
export interface AutonomyConfig {
  /** Pode executar comandos no terminal Linux embutido sem confirmação. */
  terminal: boolean;
  /** Pode importar repositórios do GitHub. */
  githubRead: boolean;
  /** Pode criar branch/commit/enviar ao GitHub (push) sem confirmação. */
  githubWrite: boolean;
  /** Máximo de passos por tarefa para evitar loops infinitos. */
  maxSteps: number;
}

export const DEFAULT_AUTONOMY: AutonomyConfig = {
  terminal: true,
  githubRead: true,
  githubWrite: false,
  maxSteps: 16
};

const AUTONOMY_KEY = "nexora.autonomy.v1";

export function loadAutonomy(): AutonomyConfig {
  try {
    const raw = localStorage.getItem(AUTONOMY_KEY);
    if (!raw) return autonomyFromSettings(null);
    const parsed = JSON.parse(raw) as Partial<AutonomyConfig>;
    return {
      terminal: parsed.terminal !== false,
      githubRead: parsed.githubRead !== false,
      githubWrite: parsed.githubWrite === true,
      maxSteps: clampSteps(parsed.maxSteps)
    };
  } catch {
    return autonomyFromSettings(null);
  }
}

export function saveAutonomy(patch: Partial<AutonomyConfig>): AutonomyConfig {
  const next: AutonomyConfig = { ...loadAutonomy(), ...patch };
  next.maxSteps = clampSteps(next.maxSteps);
  try { localStorage.setItem(AUTONOMY_KEY, JSON.stringify(next)); } catch { /* noop */ }
  return next;
}

/** A autonomia do terminal acompanha a configuração de IA já existente. */
export function autonomyFromSettings(settings: AiSettings | null): AutonomyConfig {
  return {
    ...DEFAULT_AUTONOMY,
    terminal: settings ? settings.terminalAutonomy !== false : DEFAULT_AUTONOMY.terminal
  };
}

function clampSteps(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : DEFAULT_AUTONOMY.maxSteps;
  return Math.max(3, Math.min(40, n));
}
