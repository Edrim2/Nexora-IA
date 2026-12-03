import { applySearchReplace, type SearchReplaceEdit } from "./CodeWriter.ts";
import { unifiedDiff } from "./diff.ts";
import { normalizePath } from "./paths.ts";
import type { DetectedError, FixProposal, WorkspaceFs } from "./types.ts";

/**
 * AutoFix: preparação de correções.
 *
 * Dois caminhos:
 * 1. `deterministic` — regras locais verificáveis (sempre testáveis).
 * 2. `ai` — motor de código injetado (`CodeAssistant`); a saída é validada
 *    (arquivo real, `search` existe, `after` difere) antes de virar proposta.
 *
 * `requiresApproval` marca correções que precisam de revisão humana.
 * Nada é aplicado automaticamente sem `applyFix(..., { authorized: true })`.
 */

/** Motor de IA para geração de correções. Injetado; ausente = só determinístico. */
export interface CodeAssistant {
  /** Deve devolver JSON `{ edits: [{search, replace}], rationale }`. */
  proposeFix(prompt: string, systemPrompt?: string): Promise<string>;
}

let fixCounter = 0;

export class AutoFix {
  private readonly fs: WorkspaceFs;
  private readonly assistant?: CodeAssistant;

  constructor(fs: WorkspaceFs, assistant?: CodeAssistant) {
    this.fs = fs;
    this.assistant = assistant;
  }

  /** Tenta correção determinística. `null` se não houver regra aplicável. */
  async deterministicFix(error: DetectedError): Promise<FixProposal | null> {
    const path = error.file ? normalizePath(error.file) : null;

    // 1. TypeScript TS6133: variável/import declarado e nunca lido.
    if (error.code === "TS6133" || /is declared but its value is never read/i.test(error.message) ||
        /is defined but never used/i.test(error.message)) {
      const name = extractDeclaredName(error.message);
      if (name && path && (await this.fs.exists(path))) {
        const before = await this.fs.read(path);
        const after = removeUnusedImport(before, name);
        if (after !== before) return this.proposal(error, path, before, after, "Remoção de import não utilizado.", "low");
        const afterLocal = removeUnusedLocal(before, name);
        if (afterLocal !== before) return this.proposal(error, path, before, afterLocal, "Remoção de declaração não utilizada.", "low");
      }
    }

    // 2. TS2304: nome não encontrado -> não inventamos declaração.
    // 3. TS1005 / sintaxe -> não adivinhamos.

    // 4. Formatação de arquivo (não altera semântica).
    if (path && (await this.fs.exists(path))) {
      const before = await this.fs.read(path);
      const after = normalizeTextFile(before);
      if (after !== before && (error.kind === "unknown" || error.kind === "test" || error.kind === "syntax")) {
        return this.proposal(error, path, before, after, "Normalização de quebras de linha e linha final.", "low");
      }
    }

    return null;
  }

  /** Correção assistida por IA, validada. */
  async aiFix(error: DetectedError, extraContext = ""): Promise<FixProposal | null> {
    if (!this.assistant) return null;

    const path = error.file ? normalizePath(error.file) : null;
    if (!path || !(await this.fs.exists(path))) return null;

    const before = await this.fs.read(path);
    const prompt = [
      "Você é um agente de correção de código.",
      "Responda APENAS com JSON válido no formato:",
      `{"rationale":"...","edits":[{"search":"texto exato presente no arquivo","replace":"novo texto"}]}`,
      "`search` deve ocorrer EXATAMENTE UMA VEZ no arquivo. Não invente código que não existe.",
      "",
      `Arquivo: ${path}`,
      `Erro (${error.kind}${error.code ? ` ${error.code}` : ""}): ${error.message}`,
      error.line ? `Linha: ${error.line}` : "",
      extraContext,
      "",
      "Conteúdo atual do arquivo:",
      "```",
      before,
      "```"
    ].filter(Boolean).join("\n");

    let raw: string;
    try {
      raw = await this.assistant.proposeFix(prompt, "Retorne apenas JSON. Sem comentários.");
    } catch {
      return null;
    }

    const parsed = extractJson(raw);
    if (!parsed || !Array.isArray(parsed.edits)) return null;

    const edits: SearchReplaceEdit[] = [];
    for (const edit of parsed.edits) {
      if (typeof edit?.search !== "string" || typeof edit?.replace !== "string") return null;
      edits.push({ search: edit.search, replace: edit.replace });
    }
    if (edits.length === 0) return null;

    let after: string;
    try {
      after = applySearchReplace(before, edits);
    } catch {
      return null; // `search` não encontrado ou ambíguo -> proposta inválida.
    }

    if (after === before) return null;

    return this.proposal(
      error, path, before, after,
      typeof parsed.rationale === "string" ? parsed.rationale : "Correção sugerida pelo motor de IA.",
      "medium", "ai", true
    );
  }

  /** Determinístico primeiro; IA como fallback; senão, `human`. */
  async proposeFix(error: DetectedError, extraContext = ""): Promise<FixProposal> {
    const deterministic = await this.deterministicFix(error);
    if (deterministic) return deterministic;

    const ai = await this.aiFix(error, extraContext);
    if (ai) return ai;

    const path = error.file ? normalizePath(error.file) : "";
    return {
      id: nextFixId(),
      error, path,
      before: path && (await this.fs.exists(path)) ? await this.fs.read(path) : null,
      after: null, diff: "",
      rationale: "Nenhuma correção automática segura foi encontrada. Requer decisão humana.",
      source: "human", risk: "high", requiresApproval: true, applicable: false
    };
  }

  /** Aplica uma proposta. Exige `authorized: true`. */
  async applyFix(proposal: FixProposal, options: { authorized: boolean }): Promise<boolean> {
    if (!options.authorized) throw new Error("Aplicação de correção não autorizada.");
    if (!proposal.applicable || proposal.after === null) return false;

    await this.fs.write(proposal.path, proposal.after);
    return true;
  }

  private proposal(
    error: DetectedError,
    path: string,
    before: string,
    after: string,
    rationale: string,
    risk: FixProposal["risk"],
    source: FixProposal["source"] = "deterministic",
    requiresApproval = false
  ): FixProposal {
    return {
      id: nextFixId(), error, path, before, after,
      diff: unifiedDiff(before, after, { fromFile: `a/${path}`, toFile: `b/${path}` }),
      rationale, source, risk, requiresApproval, applicable: true
    };
  }
}

function nextFixId(): string {
  fixCounter += 1;
  return `fix-${Date.now().toString(36)}-${fixCounter.toString(36)}`;
}

// ------------------------------------------------------------ texto puro

export function normalizeTextFile(content: string): string {
  const withoutCr = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = withoutCr.split("\n").map(line => line.replace(/[ \t]+$/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n") + (lines.length > 0 ? "\n" : "");
}

function extractDeclaredName(message: string): string | null {
  const match = /'([^']+)'/.exec(message) ?? /"([^"]+)"/.exec(message);
  return match ? match[1] : null;
}

/** Remove `name` de imports. Se a importação ficar vazia, remove a linha. */
export function removeUnusedImport(content: string, name: string): string {
  const lines = content.split(/\r?\n/);
  const out: string[] = [];

  for (const line of lines) {
    if (!/^\s*import\s/.test(line)) { out.push(line); continue; }

    const rebuilt = rebuildImportWithout(line, name);
    if (rebuilt === null) continue;      // importação removida
    if (rebuilt !== undefined) { out.push(rebuilt); continue; }
    out.push(line);                       // nada a mudar
  }

  return out.join("\n");
}

/**
 * `null` = remover linha; `undefined` = preservar; string = linha reescrita.
 */
function rebuildImportWithout(line: string, name: string): string | null | undefined {
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  const semi = line.trimEnd().endsWith(";") ? ";" : "";

  // separa "from 'x'"
  const fromMatch = /\bfrom\s+(["'])([^"']+)\1/.exec(line);
  const fromClause = fromMatch ? ` from ${fromMatch[1]}${fromMatch[2]}${fromMatch[1]}` : "";
  const head = fromMatch ? line.slice(0, fromMatch.index) : line.replace(/;\s*$/, "");

  const braceMatch = /\{([^}]*)\}/.exec(head);
  if (braceMatch) {
    const before = head.slice(0, braceMatch.index).replace(/^\s*import\s*/, "").replace(/,\s*$/, "").trim();
    const after = head.slice(braceMatch.index + braceMatch[0].length).trim();
    void after;

    const specifiers = braceMatch[1].split(",").map(s => s.trim()).filter(Boolean);
    const kept = specifiers.filter(spec => localNameOf(spec) !== name);

    const defaultPart = before; // `import Default, {...}` -> Default
    const removeDefault = defaultPart === name;
    const effectiveDefault = removeDefault ? "" : defaultPart;

    if (kept.length === specifiers.length && !removeDefault) return undefined;

    const parts: string[] = [];
    if (effectiveDefault) parts.push(effectiveDefault);
    if (kept.length > 0) parts.push(`{ ${kept.join(", ")} }`);
    if (parts.length === 0) return null;

    return `${indent}import ${parts.join(", ")}${fromClause}${semi}`;
  }

  // `import name from "x"` / `import name`
  const plain = /^\s*import\s+([A-Za-z0-9_$]+)\s*$/.exec(head.trimEnd());
  if (plain && plain[1] === name) return null;

  // `import * as name from "x"`
  const namespace = /^\s*import\s+\*\s+as\s+([A-Za-z0-9_$]+)\s*$/.exec(head.trimEnd());
  if (namespace && namespace[1] === name) return null;

  // `import name, ...` — só removemos se for `name` sem chaves e sem resto
  const plainWithFrom = /^\s*import\s+([A-Za-z0-9_$]+)\s*,/.exec(head);
  if (plainWithFrom && plainWithFrom[1] === name) {
    const rest = head.slice(plainWithFrom[0].length).trim();
    return `${indent}import ${rest}${fromClause}${semi}`;
  }

  return undefined;
}

function localNameOf(specifier: string): string {
  const parts = specifier.split(/\s+as\s+/);
  return (parts[parts.length - 1] ?? specifier).trim();
}

export function removeUnusedLocal(content: string, name: string): string {
  const escaped = escapeRegExp(name);
  const lines = content.split(/\r?\n/);
  const patterns = [
    new RegExp(`^\\s*(?:const|let|var)\\s+${escaped}\\s*(?::[^=;]+)?=.*;?\\s*$`),
    new RegExp(`^\\s*(?:private|public|protected|readonly|\\s)*${escaped}\\s*:.*;\\s*$`)
  ];
  const out = lines.filter(line => !patterns.some(p => p.test(line)));
  return out.join("\n");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface AiEditJson { rationale?: unknown; edits?: Array<{ search?: unknown; replace?: unknown }> }

function extractJson(raw: string): AiEditJson | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as AiEditJson;
  } catch {
    return null;
  }
}

