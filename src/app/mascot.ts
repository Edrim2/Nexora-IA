/**
 * Estado e preferências do mascote da NEXORA.
 * Módulo puro (sem React/DOM) para ser testado em Node.
 */
export const MASCOT_STORAGE_KEY = "nexora.mascot.visible.v1";

export type MascotState = "idle" | "thinking" | "responding";

export interface MascotStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MascotTurn {
  loading: boolean;
  streamingText?: string | null;
}

/** Ociosa quando não há turno; pensando antes do 1º token; respondendo enquanto o texto chega. */
export function deriveMascotState(turn: MascotTurn): MascotState {
  if (!turn.loading) return "idle";
  return typeof turn.streamingText === "string" && turn.streamingText.trim().length > 0
    ? "responding"
    : "thinking";
}

export function mascotStateLabel(state: MascotState): string {
  if (state === "thinking") return "pensando";
  if (state === "responding") return "respondendo";
  return "ociosa";
}

/** Balão de fala curto, sempre coerente com o estado atual. */
export function mascotSpeech(
  state: MascotState,
  context: { hasMessages?: boolean; error?: boolean } = {}
): string {
  if (state === "thinking") return "Deixa eu pensar…";
  if (state === "responding") return "Escrevendo a resposta…";
  if (context.error) return "Algo não deu certo. Quer tentar de novo?";
  return context.hasMessages
    ? "Estou por aqui. Precisa de mais alguma coisa?"
    : "Oi! Eu sou a NEXORA. Como posso ajudar?";
}

function defaultStore(): MascotStore | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch { /* armazenamento bloqueado */ }
  return null;
}

/** Visível por padrão; só esconde se o usuário pediu explicitamente. */
export function loadMascotVisible(store?: MascotStore | null): boolean {
  try {
    const target = store === undefined ? defaultStore() : store;
    const raw = target?.getItem(MASCOT_STORAGE_KEY);
    return raw !== "0" && raw !== "false";
  } catch {
    return true;
  }
}

export function saveMascotVisible(visible: boolean, store?: MascotStore | null): void {
  try {
    const target = store === undefined ? defaultStore() : store;
    target?.setItem(MASCOT_STORAGE_KEY, visible ? "1" : "0");
  } catch { /* armazenamento cheio/bloqueado: preferência só nesta sessão */ }
}
