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
const CREATE_VERB = /\b(crie|cria|criar|faça|faz|faca|construa|constrói|constroi|construir|implemente|implementa|implementar|desenvolva|desenvolve|desenvolver|monte|monta|montar)\b/i;
const BUILD_OBJECT = /\b(jogo|game|app|aplicativo|site|website|p[áa]gina|landing|projeto|sistema|ferramenta|script|calculadora|dashboard|clone|portf[óo]lio)\b/i;

/** Pedido de "crie algo" (jogo, app, site...) - mesmo sem repositório. */
export function looksLikeBuildRequest(message: string): boolean {
  const text = message.trim();
  if (text.length < 12) return false;

  // Pergunta não é pedido: "como faço um jogo?" não inicia missão.
  if (/[?]\s*$/.test(text)) return false;
  if (/^\s*(como|o que|qual|quais|por que|porque|explique|me explique|d[áa] para|posso|consigo|vale a pena)\b/i.test(text)) {
    return false;
  }

  return CREATE_VERB.test(text) && BUILD_OBJECT.test(text);
}

/** Nome de pasta seguro a partir do objetivo. */
export function slugifyGoal(goal: string): string {
  return goal
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "projeto";
}

export function detectAutonomousIntent(message: string, autonomyEnabled: boolean): AutonomousIntent {
  const text = message.trim();

  // /criar <objetivo> força uma missão de construção no workspace.
  const build = text.match(/^\/criar\s+([\s\S]+)/i);
  if (build) {
    return { autonomous: true, explicit: true, goal: build[1].trim() };
  }

  const explicit = text.match(EXPLICIT);
  if (explicit) {
    return { autonomous: true, explicit: true, goal: explicit[2].trim() };
  }

  // "crie um jogo completo": constrói no workspace (com autonomia ligada).
  if (autonomyEnabled && looksLikeBuildRequest(text)) {
    return { autonomous: true, explicit: false, goal: text };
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
