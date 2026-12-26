/** Motor de pesquisa. Sem provedor pago. */

/** Chave de localStorage compartilhada entre a aba Pesquisa e o chat. */
export const SEARXNG_STORAGE_KEY = "nexora.searxng.url";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

export interface SearchProvider {
  id: string;
  label: string;
  /** `true` se pode buscar. */
  available(): Promise<boolean>;
  search(query: string, limit?: number): Promise<SearchResult[]>;
}

/** Sem provedor configurado: honesto. */
export class NoSearchProvider implements SearchProvider {
  id = "none";
  label = "Nenhum provedor configurado";
  async available(): Promise<boolean> { return false; }
  async search(): Promise<SearchResult[]> { return []; }
}

/**
 * SearXNG self-hosted (gratuito, sem chave paga).
 * `baseUrl` aponta para uma instância própria; formato JSON.
 */
export class SearXngProvider implements SearchProvider {
  id = "searxng";
  label = "SearXNG (self-hosted)";
  private readonly baseUrl: string;
  constructor(baseUrl: string) { this.baseUrl = baseUrl; }

  async available(): Promise<boolean> {
    if (!this.baseUrl) return false;
    try {
      const response = await fetch(`${this.baseUrl.replace(/\/+$/, "")}/healthz`);
      return response.ok;
    } catch { return false; }
  }

  async search(query: string, limit = 10): Promise<SearchResult[]> {
    if (!this.baseUrl) throw new Error("SearXNG não configurado.");
    const url = `${this.baseUrl.replace(/\/+$/, "")}/search?q=${encodeURIComponent(query)}&format=json`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`SearXNG respondeu HTTP ${response.status}.`);
    const data = await response.json() as { results?: Array<{ title?: string; url?: string; content?: string }> };
    return (data.results ?? []).slice(0, limit).map(r => ({
      title: r.title ?? "(sem título)",
      url: r.url ?? "",
      snippet: r.content ?? "",
      source: "searxng"
    })).filter(r => r.url.length > 0);
  }
}

/** Busca web sem provedor externo não é possível; a app não finge. */
export const NO_WEB_SEARCH_MESSAGE =
  "Nenhum provedor de busca web configurado. Configure uma instância SearXNG self-hosted (gratuita) " +
  "ou adicione fontes manualmente. Nenhum resultado é inventado.";
