/**
 * Decide quando uma mensagem do chat vira uma missão autônoma no terminal.
 *
 * Regra: só por comando explícito (/agente, /auto, /missao) ou, com autonomia
 * ligada, quando a mensagem tem um repositório GitHub E um verbo de ação.
 * Perguntas normais sobre código continuam sendo conversa.
 */
export interface AutonomousIntent {
  autonomous: boolean;
  explicit: boolean;
  goal: string;
}

const EXPLICIT = /^\/(agente|auto|missao|missão)\s+([\s\S]+)/i;
const REPO_URL = /https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)/i;
const ACTION_VERB = /\b(clone|clonar|execute|executar|rode|rodar|crie|criar|edite|editar|corrija|corrigir|implemente|implementar|instale|instalar|teste|testar|build|compile|compilar)\b/i;

export function detectAutonomousIntent(message: string, autonomyEnabled: boolean): AutonomousIntent {
  const text = message.trim();
  const explicit = text.match(EXPLICIT);
  if (explicit) {
    return { autonomous: true, explicit: true, goal: explicit[2].trim() };
  }

  const hasRepo = REPO_URL.test(text);
  const wantsAction = ACTION_VERB.test(text);
  if (autonomyEnabled && hasRepo && wantsAction) {
    return { autonomous: true, explicit: false, goal: text };
  }

  return { autonomous: false, explicit: false, goal: text };
}

/** Extrai owner/repo de uma mensagem (URL do GitHub ou github.com/owner/repo). */
export function extractRepo(message: string): { owner: string; repo: string } | null {
  const url = message.match(REPO_URL) ?? message.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
  if (!url) return null;
  const owner = url[1].replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "").trim();
  const repo = url[2].replace(/\.git$/i, "").replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "").trim();
  return owner && repo ? { owner, repo } : null;
}
