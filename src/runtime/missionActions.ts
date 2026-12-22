/**
 * Protocolo de ações dos agentes da NEXORA.
 *
 * Em vez de escrever código via `printf` no shell, o agente responde com ações
 * estruturadas em JSON. O app valida, executa e devolve o resultado real.
 * Puro e testável.
 */
export type MissionAction =
  | { tool: "run"; command: string }
  | { tool: "write"; path: string; content: string }
  | { tool: "edit"; path: string; search: string; replace: string }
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

  return { error: `Ferramenta desconhecida: "${tool}". Use run, write, edit, read, done ou blocked.` };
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
