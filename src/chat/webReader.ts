/**
 * Leitura de páginas da web para o contexto da NEXORA.
 *
 * Só age quando o próprio usuário envia um endereço http(s) na mensagem.
 * Baixa o HTML pelo mesmo caminho do app (CapacitorHttp no Android), converte
 * para texto simples e limita o tamanho. Não executa scripts e não segue links.
 */
import { appFetch } from "../app/capacitorFetch.ts";

export const MAX_PAGE_CHARS = 4000;
export const MAX_URLS_PER_MESSAGE = 2;

export interface PageText {
  url: string;
  text: string;
}

export type PageFetcher = (url: string) => Promise<{ ok: boolean; status: number; text: string }>;

export function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  const unique = [...new Set(matches.map(url => url.replace(/[.,;:!?]+$/, "")))];
  return unique.slice(0, MAX_URLS_PER_MESSAGE);
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&apos;": "'", "&nbsp;": " "
};

export function htmlToText(html: string, maxChars = MAX_PAGE_CHARS): string {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|br)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, entity => ENTITIES[entity.toLowerCase()] ?? " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

export async function fetchPageText(url: string, fetcher: PageFetcher = defaultFetcher): Promise<PageText> {
  if (!/^https?:\/\//i.test(url)) throw new Error("Endereço inválido: use http:// ou https://.");
  const response = await fetcher(url);
  if (!response.ok) {
    throw new Error(`o site respondeu HTTP ${response.status}`);
  }
  const text = htmlToText(response.text);
  if (!text) throw new Error("a página não tem texto legível");
  return { url, text };
}

const defaultFetcher: PageFetcher = async url => {
  const response = await appFetch(url, { method: "GET" });
  return { ok: response.ok, status: response.status, text: response.text };
};
