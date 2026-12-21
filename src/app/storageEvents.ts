/**
 * Aviso global de falha de armazenamento.
 *
 * O localStorage enche e as gravações falham em silêncio em vários pontos
 * (projetos, conversas, configurações). Este evento deixa a interface avisar
 * o usuário em vez de perder dados sem explicação.
 */
export const STORAGE_ERROR_EVENT = "nexora:storage-error";

export function reportStorageError(detail: string): void {
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent(STORAGE_ERROR_EVENT, { detail }));
    }
  } catch {
    /* sem janela: ignora */
  }
}

export function subscribeStorageErrors(listener: (detail: string) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => listener(String((event as CustomEvent).detail ?? "Falha ao salvar dados."));
  window.addEventListener(STORAGE_ERROR_EVENT, handler);
  return () => window.removeEventListener(STORAGE_ERROR_EVENT, handler);
}
