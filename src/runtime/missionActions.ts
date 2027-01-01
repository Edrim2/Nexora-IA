/**
 * Protocolo de ações dos agentes da NEXORA.
 *
 * Em vez de escrever código via `printf` no shell, o agente responde com ações
 * estruturadas em JSON. O app valida, executa e devolve o resultado real.
 * Puro e testável.
 */
export interface DiffHunk {
  search: string;
  replace: string;
}

export type MissionAction =
  | { tool: "run"; command: string }
  | { tool: "write"; path: string; content: string }
  | { tool: "append"; path: string; content: string }
  | { tool: "edit"; path: string; search: string; replace: string }
  | { tool: "patch"; path: string; hunks: DiffHunk[] }
  | { tool: "read"; path: string }
  | { tool: "done"; summary: string }
  | { tool: "blocked"; reason: string };

export interface ParsedActions {
  actions: MissionAction[];
  errors: string[];
}

const MAX_ACTIONS = 8;
const MAX_CONTENT = 200_000;
const MAX_COMMAND = 4000;
const MAX_TOTAL_CONTENT = 400_000;

/**
 * Aceita o caminho absoluto do workspace da VM (`/workspace/src/a.ts`) e
 * devolve relativo (`src/a.ts`). Outros absolutos continuam inválidos.
 */
export function normalizeActionPath(path: string): string {
  const clean = (path ?? "").trim();
  if (clean === "/workspace") return "";
  if (clean.startsWith("/workspace/")) return clean.slice("/workspace/".length);
  return clean;
}

/** Caminho relativo e seguro dentro do workspace (sem `..`, absoluto, etc.). */
export function isSafeRepoPath(path: string): boolean {
  if (typeof path !== "string") return false;
  const clean = path.trim();
  if (!clean || clean.length > 300) return false;
  if (clean.startsWith("/") || clean.startsWith("\\") || /^[a-zA-Z]:[\\/]/.test(clean)) return false;
  if (clean.includes("\\") || clean.includes("\u0000")) return false;
  if (clean.split("/").some(part => part === ".." || part === "")) return false;
  return true;
}

/** Extrai objetos JSON de um texto, respeitando strings (aceita vários seguidos). */
export function extractJsonObjects(text: string): unknown[] {
  const clean = text.replace(/```[a-zA-Z0-9+#.-]*\n?/g, "").replace(/```/g, "");
  const objects: unknown[] = [];
  let depth = 0;
  let start = -1;
  let quote: string | null = null;
  let escaped = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"') { quote = ch; continue; }
    if (ch === "{" || ch === "[") {
      if (depth === 0) start = i;
      depth++;
      continue;
    }
    if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0 && start !== -1) {
        const raw = clean.slice(start, i + 1);
        start = -1;
        try { objects.push(JSON.parse(raw)); } catch { /* ignora bloco inválido */ }
      }
      if (depth < 0) depth = 0;
    }
  }
  return objects;
}

/** Blocos no formato Aider/Cline: <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE. */
export function parseSearchReplaceBlocks(text: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  const start = /^<<<<<<< SEARCH\s*$/im;
  const mid = /^=======\s*$/im;
  const end = /^>>>>>>> REPLACE\s*$/im;
  let cursor = 0;

  while (cursor < text.length) {
    const open = start.exec(text.slice(cursor));
    if (!open) break;
    const afterOpen = cursor + open.index + open[0].length;
    const divider = mid.exec(text.slice(afterOpen));
    if (!divider) break;
    const afterDivider = afterOpen + divider.index + divider[0].length;
    const close = end.exec(text.slice(afterDivider));
    if (!close) break;

    const search = text.slice(afterOpen, afterOpen + divider.index).replace(/^\r?\n|\r?\n$/g, "");
    const replace = text.slice(afterDivider, afterDivider + close.index).replace(/^\r?\n|\r?\n$/g, "");
    if (search.trim()) hunks.push({ search, replace });
    cursor = afterDivider + close.index + close[0].length;
  }

  return hunks;
}

function validate(raw: unknown): { action?: MissionAction; error?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "A ação precisa ser um objeto JSON." };
  }
  const record = raw as Record<string, unknown>;
  const tool = typeof record.tool === "string" ? record.tool : "";

  const path = typeof record.path === "string" ? normalizeActionPath(record.path) : "";
  const requirePath = () => isSafeRepoPath(path)
    ? null
    : `Caminho inválido (use relativo, sem ..): "${path}"`;

  if (tool === "run") {
    const command = typeof record.command === "string" ? record.command.trim() : "";
    if (!command) return { error: "run: command obrigatório." };
    if (command.length > MAX_COMMAND) return { error: "run: comando longo demais." };
    return { action: { tool, command } };
  }

  if (tool === "write") {
    const pathError = requirePath();
    if (pathError) return { error: `write: ${pathError}` };
    if (typeof record.content !== "string") return { error: "write: content (string) obrigatório." };
    if (record.content.length > MAX_CONTENT) return { error: "write: conteúdo grande demais." };
    // Se a resposta trouxer blocos SEARCH/REPLACE, aplica como patch cirúrgico
    // em vez de sobrescrever o arquivo inteiro (evita truncar código).
    const hunks = parseSearchReplaceBlocks(record.content);
    if (hunks.length > 0) return { action: { tool: "patch", path, hunks } };
    return { action: { tool, path, content: record.content } };
  }

  if (tool === "append") {
    const pathError = requirePath();
    if (pathError) return { error: `append: ${pathError}` };
    if (typeof record.content !== "string") return { error: "append: content (string) obrigatório." };
    if (!record.content) return { error: "append: content não pode ser vazio." };
    if (record.content.length > MAX_CONTENT) return { error: "append: conteúdo grande demais." };
    return { action: { tool, path, content: record.content } };
  }

  if (tool === "edit") {
    const pathError = requirePath();
    if (pathError) return { error: `edit: ${pathError}` };
    const search = typeof record.search === "string" ? record.search : "";
    const replace = typeof record.replace === "string" ? record.replace : "";
    if (!search.trim()) return { error: "edit: search obrigatório." };
    return { action: { tool, path, search, replace } };
  }

  if (tool === "patch") {
    const pathError = requirePath();
    if (pathError) return { error: `patch: ${pathError}` };
    const rawHunks = Array.isArray(record.hunks) ? record.hunks.slice(0, 20) : [];
    const hunks: DiffHunk[] = [];
    for (const hunk of rawHunks) {
      if (!hunk || typeof hunk !== "object") return { error: "patch: cada hunk precisa de search e replace." };
      const item = hunk as Record<string, unknown>;
      const search = typeof item.search === "string" ? item.search : "";
      const replace = typeof item.replace === "string" ? item.replace : "";
      if (!search.trim()) return { error: "patch: search obrigatório em cada hunk." };
      hunks.push({ search, replace });
    }
    if (hunks.length === 0) return { error: "patch: hunks obrigatório (lista de busca/substituição)." };
    return { action: { tool: "patch", path, hunks } };
  }

  if (tool === "read") {
    const pathError = requirePath();
    if (pathError) return { error: `read: ${pathError}` };
    return { action: { tool, path } };
  }

  if (tool === "done") {
    const summary = typeof record.summary === "string" ? record.summary.trim() : "";
    return { action: { tool, summary: summary.slice(0, 2000) } };
  }

  if (tool === "blocked") {
    const reason = typeof record.reason === "string" ? record.reason.trim() : "";
    if (!reason) return { error: "blocked: reason obrigatório." };
    return { action: { tool, reason: reason.slice(0, 2000) } };
  }

  return { error: `Ferramenta desconhecida: "${tool}". Use run, write, append, edit, patch, read, done ou blocked.` };
}

/**
 * Detecta quando a resposta da IA parece ter sido cortada no limite de tokens
 * (ação JSON de write incompleta) e devolve uma instrução de recuperação.
 * Retorna string vazia quando não há sinal de truncamento.
 */
export function truncationRecoveryHint(rawAnswer: string): string {
  const text = (rawAnswer ?? "").trim();
  if (!text) return "";
  // Já é JSON completo e válido: nada a sugerir.
  if (extractJsonObjects(text).length > 0) return "";
  const mentionsWrite = /"tool"\s*:\s*"(write|append)"/i.test(text) || /\bwrite\s+\S+\.(js|ts|html?|css|json|py|java|kt|md)\b/i.test(text);
  if (!mentionsWrite) return "";
  // Chaves/colchetes abertos sem fechamento ou string de conteúdo terminando aberta.
  const opens = (text.match(/[{[]/g) ?? []).length;
  const closes = (text.match(/[}\]]/g) ?? []).length;
  const unbalanced = opens > closes;
  const openContentString = /"(?:content|replace|search)"\s*:\s*"[^"]*$/.test(text);
  if (!unbalanced && !openContentString) return "";
  return [
    "Sua resposta anterior foi CORTADA antes de completar o arquivo (limite de tokens).",
    "Recupere assim: 1) use write para a primeira parte do arquivo (até ~3000 chars);",
    "2) use ações append sucessivas com o restante, cada uma começando exatamente de onde a outra parou;",
    "3) não repita o conteúdo já enviado; 4) só dê done depois que o arquivo inteiro existir.",
    'Exemplo: {"tool":"append","path":"game.js","content":"continuação do código..."}'
  ].join(" ");
}

export function parseMissionActions(text: string): ParsedActions {
  // Aceita um objeto por vez ou um array de ações.
  const raws = extractJsonObjects(text ?? "").flatMap(raw => Array.isArray(raw) ? raw : [raw]);
  const actions: MissionAction[] = [];
  const errors: string[] = [];
  let contentBytes = 0;

  for (const raw of raws.slice(0, MAX_ACTIONS)) {
    const { action, error } = validate(raw);
    if (error) { errors.push(error); continue; }
    if (!action) continue;
    if (action.tool === "write") {
      contentBytes += action.content.length;
      if (contentBytes > MAX_TOTAL_CONTENT) {
        errors.push("write: muitos bytes de conteúdo nesta resposta.");
        continue;
      }
    }
    actions.push(action);
  }

  if (raws.length === 0) errors.push("Nenhuma ação JSON encontrada na resposta.");
  if (raws.length > MAX_ACTIONS) errors.push(`Máximo de ${MAX_ACTIONS} ações por resposta; o resto foi ignorado.`);
  return { actions, errors };
}

/** Aplica uma edição por busca/substituição exigindo ocorrência única. */
export function applyEdit(
  content: string,
  search: string,
  replace: string
): { ok: true; content: string } | { ok: false; error: string } {
  if (!search) return { ok: false, error: "Busca vazia." };
  const index = content.indexOf(search);
  if (index === -1) return { ok: false, error: "Texto não encontrado no arquivo." };
  if (content.indexOf(search, index + search.length) !== -1) {
    return { ok: false, error: "Texto ocorre mais de uma vez; inclua mais contexto." };
  }
  return { ok: true, content: content.slice(0, index) + replace + content.slice(index + search.length) };
}

/** Aplica vários hunks em sequência; qualquer falha aborta sem gravar o arquivo. */
export function applyDiff(
  content: string,
  hunks: readonly DiffHunk[]
): { ok: true; content: string } | { ok: false; error: string } {
  let current = content;
  for (const [index, hunk] of hunks.entries()) {
    const result = applyEdit(current, hunk.search, hunk.replace);
    if (!result.ok) {
      return { ok: false, error: `hunk #${index + 1}: ${result.error}` };
    }
    current = result.content;
  }
  return { ok: true, content: current };
}
