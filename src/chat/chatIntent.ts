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

/**
 * Pedido de criação VERDE (do zero) de jogo/app/site em HTML, sem repositório
 * e sem linguagem de modificação de algo existente. Nesses casos o chat usa o
 * construtor web direto (arquivo único + continuação) em vez do loop de terminal.
 */
const MODIFICATION_WORDS = /\b(modific\w*|alter\w*|ajust\w*|corrig\w*|consert\w*|arrum\w*|adicione?|adiciona|remova?|tire|atualiz\w*|melhor\w*|refator\w*|continue|prossiga|no seu|no jogo anterior|no app anterior|existente|atual|mesmo jogo|mesmo app)\b/i;
const WEB_TARGET = /\b(html|p[aá]gina web|site|website|jogo|game|app|aplicativo|landing|dashboard|calculadora|ferramenta|canvas|navegador)\b/i;

export function isFreshWebBuildRequest(message: string): boolean {
  const text = (message ?? "").trim();
  if (!looksLikeBuildRequest(text)) return false;
  if (REPO_URL.test(text)) return false;
  if (MODIFICATION_WORDS.test(text)) return false;
  return WEB_TARGET.test(text);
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

  // Auto-reparo do próprio repositório da NEXORA (automático quando detectar bug).
  if (autonomyEnabled && looksLikeSelfRepairRequest(text)) {
    const hasRepo = REPO_URL.test(text) || /github\.com\//i.test(text);
    const goal = hasRepo
      ? `[AUTO-REPARO NEXORA] ${text}`
      : `[AUTO-REPARO NEXORA] ${text}
Repositório alvo (próprio): https://github.com/${NEXORA_SELF_REPO.owner}/${NEXORA_SELF_REPO.repo}
Diagnostique, corrija no código-fonte, rode verificação e reporte o que foi corrigido. Não publique sem confirmação.`;
    return { autonomous: true, explicit: false, goal };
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

export const NEXORA_SELF_REPO = { owner: "Edrim2", repo: "Nexora-IA" } as const;

/** Pedido para a NEXORA mexer/corrigir o próprio código/repositório. */
export function looksLikeSelfRepairRequest(message: string): boolean {
  const text = message.trim();
  if (!text) return false;
  const selfRef = /\b(seu (pr[oó]prio )?c[oó]digo|seu reposit[oó]rio|reposit[oó]rio da nexora|c[oó]digo da nexora|c[oó]digo fonte dela|pr[oó]prio c[oó]digo dela|se (auto\s*)?corrig|se conserte|se arrume|se melhore|voc[eê] mesma|sua pr[oó]pria base)\b/i.test(text);
  const action = /\b(corrig|consert|arrum|melhor|refator|bug|erro|falha|quebr|atualiz|revis|otimiz)\b/i.test(text);
  if (selfRef && action) return true;

  // Automático: relato de bug/erro no próprio app NEXORA (sem o usuário pedir "corrija").
  const mentionsNexora = /\b(nexora|esse app|este app|o app|seu app|aqui no app|na nexora)\b/i.test(text);
  const bugSignal = /\b(bug|erro|quebrou|quebrado|n[aã]o funciona|n[aã]o abre|n[aã]o aparece|n[aã]o carrega|travou|trava|falha|falhou|sumiu|t[aá] errado|ficou errado|parou|crash|crasha)\b/i.test(text);
  const asksHow = /^\s*(como|por que|porque|o que|qual|me explica|explica)\b/i.test(text);
  return mentionsNexora && bugSignal && !asksHow;
}

/**
 * Converte linguagem natural em comando quando a intenção é clara.
 * Facilita iniciantes que não conhecem /comandos.
 * Só converte casos inequívocos; conversa normal não é alterada.
 */
export function normalizeConversationalCommand(message: string): string {
  const text = message.trim();
  if (!text || text.startsWith("/")) return text;

  // Pesquisa na web (já coberta por parseResearchCommand, mas reforça)
  if (/^(?:pesquisa|pesquise|buscar|busque|procura|procure)\b/i.test(text) && /\b(na web|na internet|online|no google|sobre)\b/i.test(text)) {
    return text; // parseResearchCommand cuida
  }

  // Ler site/link (URL já é lida automaticamente; aqui só garante comando claro)
  const url = text.match(/https?:\/\/[^\s)]+/i)?.[0];
  if (url && /^(?:leia|ler|abre|abrir|acessa|acessar|entra|entrar|olha|olhe|veja|ver)\b/i.test(text) && /\b(site|link|pagina|página|url|isso|este|essa)\b/i.test(text)) {
    return text; // leitura automática por URL já acontece
  }

  // Status
  if (/^(?:qual\s+(?:é\s+)?o\s+status|me\s+mostra\s+o\s+status|status\s+do\s+sistema|como\s+t[aá]\s+o\s+sistema|que\s+modelo\s+(?:você|voce|vc)\s+t[aá]\s+usando)$/i.test(text)) {
    return "/status";
  }

  // Verificar/testar projeto
  if (/^(?:verifica|verificar|testa|testar|roda|rodar|checa|checar)\s+(?:o\s+)?(projeto|testes?|build|app|codigo|código)(?:\s+.*)?$/i.test(text)
    || /^(?:roda|rode|executa|execute)\s+os\s+testes?(?:\s+.*)?$/i.test(text)) {
    return "/verificar";
  }

  // Enviar/publicar
  if (/^(?:envia|enviar|publica|publicar|faz|faça|fazer)\s+(?:as\s+)?(?:mudan[cç]as|altera[cç][oõ]es|commits?|push|pr|pull request)(?:\s+.*)?$/i.test(text)
    || /^(?:abre|abrir|cria|criar)\s+(?:um\s+)?pull request(?:\s+.*)?$/i.test(text)) {
    return "/enviar";
  }

  // Importar repo
  const repo = extractRepo(text);
  if (repo && /^(?:importa|importar|clona|clonar|baixa|baixar|traz|trazer|puxa|puxar)\b/i.test(text) && /\b(repo|reposit[oó]rio|projeto|github)\b/i.test(text)) {
    return `/importar ${repo.owner}/${repo.repo}`;
  }
  // URL de repo sozinha ou "clona <url>"
  if (repo && /^(?:clona|clonar|baixa|baixar|importa|importar)\s+https?:\/\//i.test(text)) {
    return `/importar ${repo.owner}/${repo.repo}`;
  }

  // Estudar repo
  if (repo && /^(?:estuda|estudar|analisa|analisar|aprende|aprender)\b/i.test(text) && /\b(repo|reposit[oó]rio|projeto|dataset)\b/i.test(text)) {
    return `/estudar ${repo.owner}/${repo.repo}`;
  }

  // Terminal: "no terminal rode ..." / "executa no terminal ..."
  const term = text.match(/^(?:no\s+terminal[,:\s]+|no\s+shell[,:\s]+)(?:roda|rode|executa|execute|faz|faça)?\s*([\s\S]+)$/i);
  if (term?.[1]?.trim()) return `/sh ${term[1].trim()}`;
  const term2 = text.match(/^(?:roda|rode|executa|execute)\s+(?:no\s+terminal|no\s+shell)\s+([\s\S]+)$/i);
  if (term2?.[1]?.trim()) return `/sh ${term2[1].trim()}`;

  // Comando shell explícito em linguagem natural: "executa git status"
  const shellCmd = text.match(/^(?:executa|execute|roda|rode)\s+((?:git|npm|pnpm|yarn|node|python3?|pip|ls|cat|pwd|mkdir|rm|cp|mv|echo|curl|wget)\b[\s\S]*)$/i);
  if (shellCmd?.[1]?.trim()) return `/sh ${shellCmd[1].trim()}`;

  // Dataset
  if (/^(?:mostra|mostrar|ver|abre|abrir)\s+(?:o\s+)?dataset$/i.test(text) || /^como\s+t[aá]\s+o\s+dataset/i.test(text)) {
    return "/dataset";
  }

  return text;
}
