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
