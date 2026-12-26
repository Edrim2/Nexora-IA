/**
 * Memória de longo prazo da NEXORA: fatos que o usuário manda guardar.
 * Fica somente no dispositivo (localStorage do WebView). Nada é enviado para fora.
 *
 * Comandos reconhecidos no chat:
 *  - "lembre que <fato>" / "guarde que <fato>" / "anote que <fato>"
 *  - "esqueça tudo" / "apague a memória"
 */

export const MEMORY_STORAGE_KEY = "nexora.memory.v1";
export const MAX_FACTS = 50;
export const MAX_FACT_CHARS = 300;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStore(): KeyValueStore {
  const ls = (globalThis as { localStorage?: KeyValueStore }).localStorage;
  if (ls) return ls;
  // Ambiente sem localStorage (ex.: testes em Node): memória só em RAM.
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); }
  };
}

export function loadFacts(store: KeyValueStore = defaultStore()): string[] {
  try {
    const raw = store.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export function saveFact(fact: string, store: KeyValueStore = defaultStore()): string[] {
  const clean = fact.trim().slice(0, MAX_FACT_CHARS);
  if (!clean) throw new Error("A memória está vazia.");
  const facts = loadFacts(store).filter(item => item !== clean);
  facts.push(clean);
  const kept = facts.slice(-MAX_FACTS);
  store.setItem(MEMORY_STORAGE_KEY, JSON.stringify(kept));
  return kept;
}

export function clearFacts(store: KeyValueStore = defaultStore()): void {
  store.removeItem(MEMORY_STORAGE_KEY);
}

/** Remove um fato específico da memória do chat. */
export function removeFact(fact: string, store: KeyValueStore = defaultStore()): string[] {
  const clean = fact.trim();
  const next = loadFacts(store).filter(item => item !== clean);
  if (next.length === 0) store.removeItem(MEMORY_STORAGE_KEY);
  else store.setItem(MEMORY_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export type MemoryCommand =
  | { type: "remember"; fact: string }
  | { type: "forget" };

const REMEMBER = /^\s*(?:lembre|lembra|guarde|anote)\s+(?:que\s+)?(.+)$/is;
const FORGET = /^\s*(?:esqueça|esqueca|apague)\s+(?:tudo|a\s+mem[oó]ria|tudo\s+que\s+voc[eê]\s+sabe)\s*\.?\s*$/i;

export function parseMemoryCommand(text: string): MemoryCommand | null {
  if (FORGET.test(text)) return { type: "forget" };
  const match = REMEMBER.exec(text);
  if (match && match[1].trim()) return { type: "remember", fact: match[1].trim() };
  return null;
}
