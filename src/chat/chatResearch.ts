// Pesquisa na web pelo chat usando o SearXNG já configurado na aba Pesquisa.
//
// A NEXORA só pesquisa quando o usuário pede de forma explícita (/pesquisar,
// "pesquise ...", "busque na web ..."). Os resultados e o conteúdo das
// primeiras páginas viram evidência no prompt, e as URLs usadas voltam como
// fontes na resposta. Sem provedor configurado, nada é inventado.

import {
  NO_WEB_SEARCH_MESSAGE,
  NoSearchProvider,
  SearXngProvider,
  type SearchProvider,
  type SearchResult
} from "../research/SearchProvider.ts";
import { fetchPageText, type PageFetcher } from "./webReader.ts";

export const MAX_RESEARCH_RESULTS = 6;
export const MAX_RESEARCH_PAGES = 2;
export const MAX_RESEARCH_QUERY_CHARS = 300;

export interface WebResearchOptions {
  provider?: SearchProvider;
  /** URL do SearXNG; `undefined` lê a configuração salva (aba Pesquisa). */
  searxngUrl?: string;
  limit?: number;
  /** Quantas páginas baixar além dos trechos da busca. */
  pageLimit?: number;
  fetcher?: PageFetcher;
}

export interface ResearchedPage {
  url: string;
  title: string;
  text: string;
}

export interface WebResearchOutcome {
  ok: boolean;
  query: string;
  results: SearchResult[];
  pages: ResearchedPage[];
  failures: string[];
  error?: string;
}

function cleanQuery(raw: string): string {
  let text = raw.trim();
  for (let i = 0; i < 3; i += 1) {
    text = text
      .replace(/^[\s"'“”`]+|[\s"'“”`]+$/g, "")
      .replace(/[?!.]+$/g, "")
      .trim();
  }
  return text
    .replace(/^sobre\s+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_RESEARCH_QUERY_CHARS);
}

const COMMAND_RE = /^\/(?:pesquisar|pesquisa|buscar|busca|research|web)\s+([\s\S]+)$/i;
const RESEARCH_VERB_RE =
  /^(?:pesquise|pesquisar)\s+(?:(?:na web|na internet|online|no google)\s+)?(?:(?:sobre|por|a respeito de)\s+)?([\s\S]+)$/i;
const WEB_VERB_RE =
  /^(?:busque|buscar|procure|procurar)\s+(?:na web|na internet|online|no google)\s+(?:(?:sobre|por|a respeito de)\s+)?([\s\S]+)$/i;

/** Extrai a consulta quando a mensagem pede pesquisa na web; senão null. */
export function parseResearchCommand(message: string): string | null {
  const text = message.trim();
  const match = COMMAND_RE.exec(text) ?? RESEARCH_VERB_RE.exec(text) ?? WEB_VERB_RE.exec(text);
  if (!match) return null;
  const query = cleanQuery(match[1]);
  return query.length >= 2 ? query : null;
}

/** Lê a URL do SearXNG configurada na aba Pesquisa (localStorage do WebView). */
export function readSearxngUrl(store?: { getItem(key: string): string | null }): string {
  try {
    const source = store ?? (globalThis as { localStorage?: { getItem(key: string): string | null } }).localStorage;
    return (source?.getItem("nexora.searxng.url") ?? "").trim();
  } catch {
    return "";
  }
}

function dedupeResults(results: readonly SearchResult[], limit: number): SearchResult[] {
  const seen = new Set<string>();
  const clean: SearchResult[] = [];
  for (const result of results) {
    const url = result.url?.trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    clean.push({
      title: result.title?.trim() || url,
      url,
      snippet: result.snippet?.trim() || "",
      source: result.source || "web"
    });
    if (clean.length >= limit) break;
  }
  return clean;
}

export async function runWebResearch(
  rawQuery: string,
  options: WebResearchOptions = {}
): Promise<WebResearchOutcome> {
  const query = rawQuery.trim().slice(0, MAX_RESEARCH_QUERY_CHARS);
  const empty = (error: string): WebResearchOutcome => ({
    ok: false, query, results: [], pages: [], failures: [], error
  });
  if (query.length < 2) return empty("Digite o que você quer pesquisar.");

  const limit = Math.max(1, Math.min(MAX_RESEARCH_RESULTS, Math.floor(options.limit ?? MAX_RESEARCH_RESULTS)));
  const pageLimit = Math.max(0, Math.min(MAX_RESEARCH_PAGES, Math.floor(options.pageLimit ?? MAX_RESEARCH_PAGES)));
  const url = options.searxngUrl !== undefined ? options.searxngUrl.trim() : readSearxngUrl();
  const provider: SearchProvider = options.provider ?? (url ? new SearXngProvider(url) : new NoSearchProvider());

  if (provider.id === "none") {
    return empty(
      `${NO_WEB_SEARCH_MESSAGE} Abra a aba Pesquisa e configure a URL do SearXNG.`
    );
  }

  let available = false;
  try { available = await provider.available(); } catch { available = false; }
  if (!available) {
    return empty(
      `O provedor de busca (${provider.label}) não respondeu. Confira a URL configurada na aba Pesquisa.`
    );
  }

  let results: SearchResult[];
  try {
    results = dedupeResults(await provider.search(query, limit), limit);
  } catch (error) {
    return empty(error instanceof Error ? error.message : "Falha na busca.");
  }
  if (results.length === 0) {
    return empty(`Nenhum resultado encontrado para "${query}".`);
  }

  const pages: ResearchedPage[] = [];
  const failures: string[] = [];
  for (const result of results.slice(0, pageLimit)) {
    try {
      const page = await fetchPageText(result.url, options.fetcher);
      pages.push({ url: page.url, title: result.title, text: page.text });
    } catch (error) {
      failures.push(`${result.url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { ok: true, query, results, pages, failures };
}

/** Bloco de evidências + regras para o modelo responder com base na pesquisa. */
export function buildResearchPrompt(query: string, outcome: WebResearchOutcome): string {
  const lines: string[] = [
    `Pesquisa web (SearXNG) já realizada pelo app para: "${query}"`,
    "",
    "Resultados da busca:",
    ...outcome.results.map((result, index) => {
      const snippet = result.snippet ? `\n   Trecho: ${result.snippet.slice(0, 400)}` : "";
      return `[${index + 1}] ${result.title} — ${result.url}${snippet}`;
    })
  ];
  if (outcome.pages.length > 0) {
    lines.push("", "Conteúdo lido das páginas:");
    for (const page of outcome.pages) {
      const index = outcome.results.findIndex(result => result.url === page.url);
      lines.push(`[${index >= 0 ? index + 1 : "•"}] ${page.url}`, page.text, "");
    }
  }
  if (outcome.failures.length > 0) {
    lines.push(`O app não conseguiu abrir estas páginas (não há conteúdo delas): ${outcome.failures.join("; ")}`);
  }
  lines.push(
    "",
    "Instruções para a resposta:",
    "- Use SOMENTE os resultados e conteúdos acima como evidência para fatos atuais ou específicos.",
    "- Cite cada fonte usada no formato [n] com o número do resultado e inclua o link quando ajudar.",
    "- Se as evidências não bastarem para responder, diga o que não foi possível confirmar.",
    "- Nunca invente fatos, números, datas, citações nem URLs."
  );
  return lines.join("\n");
}
