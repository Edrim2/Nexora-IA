/**
 * Limpeza de nomes de repositório vindos do usuário/IA.
 *
 * Textos colados do GitHub/WhatsApp podem trazer marcas invisíveis
 * (zero-width, direção de texto) que quebram a API. Puro e testável.
 */
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function cleanRepoName(value: string): string {
  return (value ?? "").replace(INVISIBLE, "").trim();
}

export function cleanRepoRef<T extends { owner: string; repo: string }>(ref: T): T {
  return { ...ref, owner: cleanRepoName(ref.owner), repo: cleanRepoName(ref.repo) };
}

/** Aceita `owner/repo`, `github.com/owner/repo` ou URL completa. */
export function parseRepoRef(value: string): { owner: string; repo: string } | null {
  const clean = (value ?? "").trim().replace(/\.git$/i, "");
  const url = clean.match(/github\.com\/([^/\s#?]+)\/([^/\s#?]+)/i);
  if (url) {
    const owner = cleanRepoName(url[1]);
    const repo = cleanRepoName(url[2]);
    return owner && repo ? { owner, repo } : null;
  }
  const plain = clean.match(/^([^/\s]+)\/([^/\s]+)$/);
  if (plain) {
    const owner = cleanRepoName(plain[1]);
    const repo = cleanRepoName(plain[2]);
    return owner && repo ? { owner, repo } : null;
  }
  return null;
}
