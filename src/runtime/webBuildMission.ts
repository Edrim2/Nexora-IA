/**
 * Construtor web direto para pedidos verdes do chat ("crie um jogo/app/site
 * em HTML").
 *
 * O loop genérico de terminal é lento e tem teto baixo de tokens por passo:
 * um jogo completo em JS não cabe numa única ação e o modelo corta o JSON.
 * Aqui usamos o caminho mais curto e robusto:
 *
 *   1. UM `index.html` autocontido (CSS/JS inline) gerado em chamada direta;
 *   2. continuação automática quando a resposta corta no limite de tokens;
 *   3. se o modelo insistir em arquivos externos, cada asset referenciado
 *      é gerado separadamente (também com continuação);
 *   4. checagens determinísticas (referências + sintaxe JS inclusive inline)
 *      e rodadas de reparo com o erro exato;
 *   5. arquivos gravados no mesmo workspace da VM/DevCore.
 *
 * Módulo puro quanto a IA/workspace (injetados), testável com fakes.
 */
import { formatCompletenessChecklist } from "../devintelligence/completenessChecklist.ts";
import {
  checkJavaScriptSyntax,
  webProjectIssueLines
} from "../devintelligence/webProjectChecks.ts";
import { htmlAssetStatus } from "./htmlPreview.ts";
import { fileKind } from "./fileKind.ts";
import type { MissionEvent, MissionResult, MissionStep } from "./MissionRunner.ts";
import type { VerifiedFile, VerifiedMissionResult } from "./verifiedMission.ts";

export interface WebBuildAi {
  generate(prompt: string, options?: {
    systemPrompt?: string;
    maxTokens?: number;
    /** Trechos do código sendo gerado (streaming ao vivo). */
    onToken?: (delta: string) => void;
  }): Promise<string>;
}

export interface WebBuildWorkspace {
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
}

/** Eventos da construção; inclui "code" para streaming de código ao vivo. */
export type WebBuildEvent = MissionEvent;

export interface WebBuildOptions {
  goal: string;
  ai: WebBuildAi;
  workspace?: WebBuildWorkspace;
  /** Teto por chamada (o padrão é alto; há fallback automático para 4096). */
  maxTokens?: number;
  shouldStop?: () => boolean;
  onEvent?: (event: WebBuildEvent) => void;
}

const HIGH_TOKENS = 12000;
const SAFE_TOKENS = 4096;
const MAX_HTML_CONTINUATIONS = 6;
const MAX_ASSET_CONTINUATIONS = 4;
const MAX_REPAIR_ROUNDS = 2;
const MAX_ASSET_FILES = 6;
const TAIL_CHARS = 1800;

const BUILDER_SYSTEM = [
  "Você é a NEXORA, engenheira web sênior. Você entrega projetos web COMPLETOS que funcionam offline no preview do app.",
  "Regras de entrega (obrigatórias):",
  "1. Gere UM ÚNICO arquivo index.html completo e autocontido: todo o CSS dentro de <style> e todo o JavaScript dentro de <script> no próprio HTML.",
  "2. Nada de <script src>, <link href>, CDN, fontes externas, imagens externas, fetch, import ou módulos: tudo embutido no arquivo.",
  "3. O documento começa com <!doctype html> e termina com </html>, sem cortes no meio.",
  "4. Implemente o comportamento COMPLETO do pedido: todas as regras, turnos, validações, estados de fim, pontuação e reinício quando aplicável. Não entregue esqueleto nem '...'.",
  "5. Responda APENAS com um bloco de código ```html contendo o documento inteiro. Sem explicações fora do bloco."
].join("\n");

const REPAIR_SYSTEM = [
  "Você é a NEXORA corrigindo um arquivo web quebrado.",
  "Devolva o arquivo COMPLETO e corrigido em um único bloco de código (```html para HTML, ```js para JS, ```css para CSS), sem explicações.",
  "Não corte o arquivo no meio: envie do início ao fim."
].join("\n");

const ASSET_SYSTEM = [
  "Você é a NEXORA criando um arquivo web separado referenciado por um index.html.",
  "Devolva APENAS o conteúdo completo do arquivo pedido em um bloco de código, sem explicações.",
  "O código deve ser compatível com navegador (JS clássico, sem import/export) e implementar tudo o que o HTML espera."
].join("\n");

// ----------------------------------------------------------- extração de código

/** Conteúdo do primeiro bloco cercado (```lang ... ```), mesmo sem fechar. */
export function extractFencedCode(raw: string): string | null {
  const text = raw ?? "";
  const open = /```([^\n`]*)\n?/g;
  let match: RegExpExecArray | null;
  let first: { contentStart: number } | null = null;
  while ((match = open.exec(text))) {
    first = { contentStart: open.lastIndex };
    break;
  }
  if (!first) return null;
  const closing = text.indexOf("```", first.contentStart);
  const end = closing === -1 ? text.length : closing;
  return text.slice(first.contentStart, end).replace(/\s+$/, "");
}

/** Extrai um documento HTML completo (ou parcial, se cortado) da resposta. */
export function extractHtmlDocument(raw: string): string {
  const text = raw ?? "";

  const fenced = extractFencedCode(text);
  if (fenced && /<!doctype|<html[\s>]/i.test(fenced)) {
    return fenced.trim();
  }

  const doctype = text.search(/<!doctype html/i);
  const htmlTag = text.search(/<html[\s>]/i);
  const start = doctype !== -1 ? doctype : htmlTag;
  if (start !== -1) {
    const close = text.lastIndexOf("</html>");
    const end = close !== -1 && close > start ? close + "</html>".length : text.length;
    return text.slice(start, end).trim();
  }

  // Último recurso: o modelo pode ter devolvido só o código sem cerca.
  if (fenced && /<body|<div|<canvas|<style|<script/i.test(fenced)) return fenced.trim();
  return "";
}

/** Código vindo de uma chamada de continuação (quase sempre sem cerca). */
export function extractContinuationCode(raw: string): string {
  const text = (raw ?? "").trim();
  if (!text) return "";
  const fenced = extractFencedCode(text);
  if (fenced !== null) return fenced.replace(/\s+$/, "");
  // Modelo às vezes introduz a continuação com uma linha de prosa.
  const lines = text.split("\n");
  while (lines.length > 1 && /^(aqui est[aá]|segue|continua[cç][aã]o|continuando|claro|ok|pronto|restante)[^]*?:?\s*$/i.test(lines[0].trim())) {
    lines.shift();
  }
  return lines.join("\n").replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/i, "");
}

/**
 * Junta a continuação ao conteúdo anterior removendo repetições de
 * sobreposição (o modelo costuma repetir as últimas linhas).
 */
export function mergeCodeContinuation(previous: string, chunk: string): string {
  const prev = previous ?? "";
  let add = (chunk ?? "").replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/i, "");
  if (!add) return prev;

  let lineBoundary = false;

  // 1) sobreposição por linhas iguais (até 12 linhas).
  const prevLines = prev.split("\n");
  const addLines = add.split("\n");
  let overlap = 0;
  const maxLines = Math.min(12, prevLines.length, addLines.length);
  for (let count = maxLines; count >= 1; count--) {
    const tail = prevLines.slice(prevLines.length - count).map(line => line.trim());
    const head = addLines.slice(0, count).map(line => line.trim());
    if (tail.every((line, index) => line.length > 0 && line === head[index])) {
      overlap = count;
      break;
    }
  }
  if (overlap > 0) {
    add = addLines.slice(overlap).join("\n");
    lineBoundary = true;
  }

  // 2) sobreposição por caracteres (cortes no meio de tokens).
  const maxChars = Math.min(500, prev.length, add.length);
  for (let length = maxChars; length >= 16; length--) {
    if (prev.endsWith(add.slice(0, length))) {
      add = add.slice(length);
      lineBoundary = false; // emenda no meio do token: sem newline extra
      break;
    }
  }

  if (!add) return prev;
  if (lineBoundary && !prev.endsWith("\n") && !add.startsWith("\n")) {
    return `${prev}\n${add}`;
  }
  return prev + add;
}

/** O documento HTML parece completo (fechou </html>)? */
export function isCompleteHtml(html: string): boolean {
  return /<\/html>\s*$/i.test((html ?? "").trim());
}

/** O arquivo JS parece cortado no meio (fim inesperado)? */
export function jsLooksTruncated(path: string, code: string): boolean {
  const findings = checkJavaScriptSyntax(path, code);
  if (findings.length === 0) return false;
  return /end of input|unterminated|unexpected end|after JSON|already declared/i.test(findings[0].message);
}

/** CSS com chaves desbalanceadas provavelmente foi cortado. */
export function cssLooksTruncated(code: string): boolean {
  const opens = (code.match(/{/g) ?? []).length;
  const closes = (code.match(/}/g) ?? []).length;
  return opens > closes;
}

// ------------------------------------------------------------------ chamada IA

function isTokenLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /max[_ ]?tokens|maximum context|context length|too many tokens|token limit|reduce the length|prompt is too long/i.test(message);
}

async function generateRobust(
  ai: WebBuildAi,
  prompt: string,
  systemPrompt: string,
  maxTokens: number,
  onToken?: (delta: string) => void
): Promise<string> {
  try {
    return await ai.generate(prompt, { systemPrompt, maxTokens, onToken });
  } catch (error) {
    if (maxTokens > SAFE_TOKENS && isTokenLimitError(error)) {
      return await ai.generate(prompt, { systemPrompt, maxTokens: SAFE_TOKENS, onToken });
    }
    throw error;
  }
}

/**
 * Encaminha os tokens do código gerado para a UI em lotes (throttle), para o
 * painel de código ao vivo não ser inundado por evento por token.
 */
function createCodeStream(emit: (event: WebBuildEvent) => void) {
  let file = "";
  let buffer = "";
  let lastFlush = 0;

  function flush(force = false) {
    if (!buffer) return;
    const now = Date.now();
    if (!force && buffer.length < 220 && now - lastFlush < 90) return;
    emit({ type: "code", text: buffer, file });
    buffer = "";
    lastFlush = now;
  }

  return {
    start(nextFile: string) {
      flush(true);
      file = nextFile;
      buffer = "";
      lastFlush = 0;
      emit({ type: "code", text: "", file, reset: true });
    },
    token(delta: string) {
      if (!delta) return;
      buffer += delta;
      flush();
    },
    end() {
      flush(true);
    }
  };
}

function continuationPrompt(tail: string, kind: "html" | "js" | "css", fileName: string): string {
  const what = kind === "html"
    ? "o documento HTML"
    : kind === "js"
      ? `o JavaScript de ${fileName}`
      : `o CSS de ${fileName}`;
  return [
    `O arquivo ${what} ficou INCOMPLETO: a resposta anterior foi cortada no limite de tokens.`,
    "Último trecho já recebido (não repita este conteúdo):",
    "<<<<<<< FIM DO TRECHO ATUAL",
    tail.slice(-TAIL_CHARS),
    ">>>>>>> FIM DO TRECHO ATUAL",
    "",
    "Continue o código EXATAMENTE a partir do final do trecho acima, sem repetir nada, sem explicações e sem cercas de código.",
    kind === "html"
      ? "Devolva apenas o HTML restante, terminando com </html>."
      : kind === "js"
        ? "Devolva apenas o JavaScript restante, completando todas as funções e fechando chaves/parênteses."
        : "Devolva apenas o CSS restante, fechando todos os seletores."
  ].join("\n");
}

// ------------------------------------------------------------------ orquestrador

export async function runWebBuildMission(options: WebBuildOptions): Promise<VerifiedMissionResult> {
  const goal = options.goal.trim();
  const emit = (event: WebBuildEvent) => { try { options.onEvent?.(event); } catch { /* noop */ } };
  const codeStream = createCodeStream(emit);
  const elapsed = (startedAt: number) => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  const maxTokens = options.maxTokens ?? HIGH_TOKENS;
  const steps: MissionStep[] = [];
  let stepCount = 0;
  const record = (command: string, output: string, error?: string) => {
    steps.push({ step: ++stepCount, command, output, error });
  };

  const fail = (summary: string, issues: string[], files: VerifiedFile[] = []): VerifiedMissionResult => ({
    ok: false,
    result: { ok: false, goal, steps, summary },
    rounds: 1,
    files,
    issues,
    verification: issues.join("\n"),
    summary
  });

  if (!goal) return fail("Objetivo vazio.", ["Objetivo vazio."]);

  // 1) Gera o index.html completo, com continuação se cortar.
  emit({ type: "plan", text: "Construção web direta: gerando index.html autocontido." });
  const builderPrompt = [
    `Pedido do usuário: ${goal}`,
    "",
    formatCompletenessChecklist(goal),
    "",
    "Lembre-se: um único index.html, CSS e JS inline, sem arquivos externos."
  ].join("\n");

  let html = "";
  try {
    codeStream.start("index.html");
    const startedAt = Date.now();
    const first = await generateRobust(
      options.ai, builderPrompt, BUILDER_SYSTEM, maxTokens, codeStream.token
    );
    html = extractHtmlDocument(first);
    emit({ type: "thought", text: `index.html recebido em ${elapsed(startedAt)} (${first.length} chars).` });
    record("generate index.html", `resposta inicial (${first.length} chars), HTML extraído: ${html.length} chars`);

    for (let continuation = 0;
      html && !isCompleteHtml(html) && continuation < MAX_HTML_CONTINUATIONS;
      continuation++) {
      if (options.shouldStop?.()) break;
      emit({ type: "thought", text: `HTML cortado; continuando automaticamente (parte ${continuation + 2}).` });
      const answer = await generateRobust(
        options.ai,
        continuationPrompt(html.slice(-TAIL_CHARS), "html", "index.html"),
        BUILDER_SYSTEM,
        maxTokens,
        codeStream.token
      );
      const piece = extractContinuationCode(answer);
      const before = html.length;
      html = mergeCodeContinuation(html, piece);
      record(`continue index.html #${continuation + 1}`, `+${html.length - before} chars`);
      if (html.length - before < 8) break; // modelo não acrescentou nada novo
    }
    codeStream.end();
  } catch (error) {
    codeStream.end();
    const message = error instanceof Error ? error.message : String(error);
    record("generate index.html", "falha na IA", message);
    return fail(`Falha ao gerar o jogo/app: ${message}`, [message]);
  }

  if (!html || !/<html[\s>]/i.test(html)) {
    return fail(
      "A IA não devolveu um documento HTML válido.",
      ["A resposta do modelo não continha um index.html reconhecível."]
    );
  }

  // 2) Arquivos iniciais + assets referenciados que o modelo não embutiu.
  const files = new Map<string, string>();
  files.set("index.html", html);

  const writeFile = async (path: string, content: string) => {
    files.set(path, content);
    try { await options.workspace?.write(path, content); } catch { /* workspace opcional */ }
    record(`write ${path}`, `arquivo escrito (${content.length} chars)`);
    emit({ type: "command", text: `write ${path} (${content.length} chars)` });
  };
  await writeFile("index.html", html);

  const ensureAssets = async (): Promise<void> => {
    const status = htmlAssetStatus(html, "index.html", Object.fromEntries(files));
    const missing = status.missing.slice(0, MAX_ASSET_FILES);
    for (const reference of missing) {
      if (options.shouldStop?.()) return;
      const path = reference.replace(/^\.\//, "");
      if (files.has(path)) continue;
      const ext = path.split(".").pop()?.toLowerCase() ?? "";
      const kind: "js" | "css" = ext === "css" ? "css" : "js";
      emit({ type: "thought", text: `Gerando arquivo referenciado que faltava: ${path}.` });
      try {
        const prompt = [
          `O index.html abaixo referencia o arquivo ${path}, que NÃO foi entregue.`,
          `Crie o conteúdo COMPLETO de ${path} agora.`,
          "",
          "index.html:",
          html.slice(0, 26000),
          "",
          `Pedido original: ${goal}`
        ].join("\n");
        codeStream.start(path);
        const startedAt = Date.now();
        let code = extractContinuationCode(
          await generateRobust(options.ai, prompt, ASSET_SYSTEM, maxTokens, codeStream.token)
        );
        record(`generate ${path}`, `conteúdo inicial (${code.length} chars)`);

        for (let i = 0; i < MAX_ASSET_CONTINUATIONS; i++) {
          const truncated = kind === "js" ? jsLooksTruncated(path, code) : cssLooksTruncated(code);
          if (!truncated) break;
          const answer = await generateRobust(
            options.ai,
            continuationPrompt(code.slice(-TAIL_CHARS), kind, path),
            ASSET_SYSTEM,
            maxTokens,
            codeStream.token
          );
          const before = code.length;
          code = mergeCodeContinuation(code, extractContinuationCode(answer));
          record(`continue ${path} #${i + 1}`, `+${code.length - before} chars`);
          if (code.length - before < 8) break;
        }
        codeStream.end();
        emit({ type: "thought", text: `${path} gerado em ${elapsed(startedAt)} (${code.length} chars).` });
        if (code.trim()) await writeFile(path, code);
      } catch (error) {
        codeStream.end();
        const message = error instanceof Error ? error.message : String(error);
        record(`generate ${path}`, "falha ao gerar asset", message);
      }
    }
  };

  await ensureAssets();

  // 3) Checagem determinística + reparo por arquivo.
  const issuesFor = () => webProjectIssueLines(Object.fromEntries(files), 12);
  let issues = issuesFor();

  for (let round = 1; round <= MAX_REPAIR_ROUNDS && issues.length > 0; round++) {
    if (options.shouldStop?.()) break;
    emit({ type: "thought", text: `Reparo automático (rodada ${round}): ${issues.length} problema(s).` });

    // Agrupa problemas pelo arquivo citado no início da linha ("path:linha msg").
    const byFile = new Map<string, string[]>();
    for (const issue of issues) {
      const path = issue.split(":")[0]?.trim() || "index.html";
      const list = byFile.get(path) ?? [];
      list.push(issue);
      byFile.set(path, list);
    }

    for (const [path, fileIssues] of [...byFile.entries()].slice(0, 3)) {
      if (options.shouldStop?.()) break;
      const current = files.get(path);
      if (current === undefined) {
        // Arquivo referenciado que continua ausente: tenta gerar como asset.
        await ensureAssets();
        continue;
      }
      const isHtml = /\.html?$/i.test(path);
      const isCss = /\.css$/i.test(path);
      const prompt = [
        `Arquivo: ${path}`,
        "",
        "Problemas encontrados pela verificação automática:",
        ...fileIssues.map(line => `- ${line}`),
        "",
        "Conteúdo atual:",
        current.slice(0, 30000),
        "",
        isHtml
          ? "Devolva o index.html COMPLETO corrigido (CSS/JS inline), do <!doctype> ao </html>."
          : "Devolva o arquivo COMPLETO corrigido, do início ao fim."
      ].join("\n");
      try {
        codeStream.start(path);
        const repairStartedAt = Date.now();
        const answer = await generateRobust(
          options.ai, prompt, REPAIR_SYSTEM, maxTokens, codeStream.token
        );
        let repaired = isHtml ? extractHtmlDocument(answer) : extractContinuationCode(answer);
        if (!repaired) { codeStream.end(); continue; }

        // Reparo de HTML também pode ter sido cortado.
        if (isHtml) {
          for (let i = 0; i < MAX_HTML_CONTINUATIONS && !isCompleteHtml(repaired); i++) {
            const cont = await generateRobust(
              options.ai,
              continuationPrompt(repaired.slice(-TAIL_CHARS), "html", path),
              REPAIR_SYSTEM,
              maxTokens,
              codeStream.token
            );
            const before = repaired.length;
            repaired = mergeCodeContinuation(repaired, extractContinuationCode(cont));
            if (repaired.length - before < 8) break;
          }
        }
        codeStream.end();
        emit({ type: "thought", text: `Reparo de ${path} concluído em ${elapsed(repairStartedAt)}.` });
        if (repaired.trim().length > current.length * 0.5) {
          await writeFile(path, repaired);
          if (isHtml) html = repaired;
          record(`repair ${path}`, `arquivo reescrito (${repaired.length} chars)`);
        }
      } catch (error) {
        codeStream.end();
        const message = error instanceof Error ? error.message : String(error);
        record(`repair ${path}`, "falha no reparo", message);
      }
    }

    // Assets que ainda faltarem após reparo do HTML.
    await ensureAssets();
    issues = issuesFor();
  }

  const finalFiles: VerifiedFile[] = [...files.entries()].map(([path, content]) => ({
    path,
    content,
    kind: fileKind(path)
  }));

  const verification = issues.length === 0
    ? `Checagem web OK: ${finalFiles.length} arquivo(s), referências e sintaxe JavaScript válidas.`
    : `Problemas restantes:\n${issues.slice(0, 8).join("\n")}`;

  record("verify", verification.slice(0, 1200), issues.length ? issues[0] : undefined);
  emit({ type: issues.length ? "error" : "done", text: verification.slice(0, 600) });

  const ok = issues.length === 0;
  const summary = ok
    ? `Build web concluído: ${finalFiles.map(file => file.path).join(", ")} (${html.length} chars no HTML).`
    : `Build web gerado com pendências: ${issues[0]}`;

  return {
    ok,
    result: { ok, goal, steps, summary },
    rounds: 1 + MAX_REPAIR_ROUNDS,
    files: finalFiles,
    issues,
    verification,
    summary
  };
}
