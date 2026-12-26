// Memória automática da NEXORA: sugestões de memórias que o modelo extrai da
// conversa e ficam PENDENTES até o usuário aceitar/editar/descartar na tela
// Memória. Nada é salvo no perfil sem revisão humana.

import { sanitizeProfile, type UserProfile } from "./Profile.ts";

export const PENDING_MEMORY_KEY = "nexora.memory.pending.v1";
export const MAX_PENDING_SUGGESTIONS = 20;
export const MAX_SUGGESTIONS_PER_TURN = 3;
export const MAX_SUGGESTION_CHARS = 240;

export type MemorySuggestionKind = "name" | "preference" | "fact";

export interface MemorySuggestion {
  id: string;
  kind: MemorySuggestionKind;
  text: string;
  createdAt: number;
  source?: string;
}

export interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStorage(): MemoryStorage {
  const ls = (globalThis as { localStorage?: MemoryStorage }).localStorage;
  if (ls) return ls;
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); }
  };
}

export function normalizeMemoryText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/^[\s\-*•"“”'`]+/, "")
    .replace(/[\s"“”'`]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SUGGESTION_CHARS);
}

function normalizeKind(value: unknown, text: string): MemorySuggestionKind {
  if (value === "name" || value === "preference" || value === "fact") return value;
  if (/^(meu nome|me chamo|pode me chamar|meu apelido)/i.test(text)) return "name";
  if (/^(eu\s+(prefiro|gosto|odeio|adoro|quero)|minha preferência)/i.test(text)) return "preference";
  return "fact";
}

function makeId(): string {
  return `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizeSuggestion(value: unknown, now: number): MemorySuggestion | null {
  if (typeof value === "string") {
    const text = normalizeMemoryText(value);
    if (text.length < 3) return null;
    return { id: makeId(), kind: normalizeKind(undefined, text), text, createdAt: now };
  }
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<MemorySuggestion>;
  const text = normalizeMemoryText(raw.text);
  if (text.length < 3) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : makeId(),
    kind: normalizeKind(raw.kind, text),
    text,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : now,
    ...(typeof raw.source === "string" && raw.source.trim() ? { source: raw.source.trim().slice(0, 300) } : {})
  };
}

export function loadPendingSuggestions(store: MemoryStorage = memoryStorage()): MemorySuggestion[] {
  try {
    const raw = store.getItem(PENDING_MEMORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .map(item => sanitizeSuggestion(item, now))
      .filter((item): item is MemorySuggestion => item !== null)
      .slice(-MAX_PENDING_SUGGESTIONS);
  } catch {
    return [];
  }
}

export function savePendingSuggestions(list: readonly MemorySuggestion[], store: MemoryStorage = memoryStorage()): void {
  const clean = list
    .map(item => sanitizeSuggestion(item, Date.now()))
    .filter((item): item is MemorySuggestion => item !== null)
    .slice(-MAX_PENDING_SUGGESTIONS);
  try {
    if (clean.length === 0) store.removeItem(PENDING_MEMORY_KEY);
    else store.setItem(PENDING_MEMORY_KEY, JSON.stringify(clean));
  } catch {
    // armazenamento cheio: não derruba o chat
  }
}

/** Linhas já salvas (perfil + fatos do chat) para evitar sugestão repetida. */
export function existingMemoryLines(profile: UserProfile, chatFacts: readonly string[] = []): string[] {
  const clean = sanitizeProfile(profile);
  return [
    ...(clean.name ? [clean.name] : []),
    ...splitLines(clean.preferences),
    ...splitLines(clean.facts),
    ...chatFacts
  ].map(line => normalizeMemoryText(line).toLowerCase()).filter(Boolean);
}

function splitLines(value: string): string[] {
  return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

/**
 * Filtra duplicadas (contra o que já está salvo e contra as pendentes) e grava.
 * Devolve só as sugestões novas que entraram na fila.
 */
export function addPendingSuggestions(
  incoming: readonly MemorySuggestion[],
  existingLines: readonly string[] = [],
  store: MemoryStorage = memoryStorage()
): MemorySuggestion[] {
  const pending = loadPendingSuggestions(store);
  const seen = new Set<string>([
    ...existingLines.map(line => normalizeMemoryText(line).toLowerCase()),
    ...pending.map(item => item.text.toLowerCase())
  ]);
  const added: MemorySuggestion[] = [];
  for (const item of incoming) {
    const clean = sanitizeSuggestion(item, Date.now());
    if (!clean) continue;
    const key = clean.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(clean);
  }
  if (added.length > 0) savePendingSuggestions([...pending, ...added], store);
  return added;
}

export function removePendingSuggestion(id: string, store: MemoryStorage = memoryStorage()): MemorySuggestion[] {
  const next = loadPendingSuggestions(store).filter(item => item.id !== id);
  savePendingSuggestions(next, store);
  return next;
}

function appendMemoryLine(current: string, addition: string, maxChars: number): string {
  const clean = normalizeMemoryText(addition);
  if (!clean) return current;
  const lines = splitLines(current);
  const normalized = lines.map(line => normalizeMemoryText(line).toLowerCase());
  if (normalized.includes(clean.toLowerCase())) return current;
  lines.push(clean);
  let joined = lines.join("\n");
  while (joined.length > maxChars && lines.length > 1) {
    lines.shift();
    joined = lines.join("\n");
  }
  return joined.slice(0, maxChars);
}

export const PROFILE_FIELD_LIMITS = {
  preferences: 2000,
  facts: 4000
} as const;

/** Aplica uma sugestão aceita ao perfil (puro; não grava nada). */
export function applySuggestionToProfile(
  profile: UserProfile,
  suggestion: Pick<MemorySuggestion, "kind" | "text">
): UserProfile {
  const clean = sanitizeProfile(profile);
  const text = normalizeMemoryText(suggestion.text);
  if (!text) return clean;
  if (suggestion.kind === "name") {
    return sanitizeProfile({ ...clean, name: text.slice(0, 80) });
  }
  if (suggestion.kind === "preference") {
    return sanitizeProfile({
      ...clean,
      preferences: appendMemoryLine(clean.preferences, text, PROFILE_FIELD_LIMITS.preferences)
    });
  }
  return sanitizeProfile({
    ...clean,
    facts: appendMemoryLine(clean.facts, text, PROFILE_FIELD_LIMITS.facts)
  });
}

/** Prompt para o modelo extrair memórias duráveis da mensagem do usuário. */
export function buildMemoryExtractionPrompt(
  userMessage: string,
  assistantText: string,
  existingLines: readonly string[] = []
): string {
  const user = userMessage.trim().slice(0, 1500);
  const assistant = assistantText.trim().slice(0, 800);
  const existing = existingLines.map(line => line.trim()).filter(Boolean).slice(-40);
  return [
    "Analise a mensagem do usuário e extraia NO MÁXIMO 3 memórias duradouras explicitamente ditas por ele sobre si mesmo (nome, preferências, fatos pessoais/projeto).",
    "Regras:",
    "- Só o que o usuário afirmou claramente; nunca invente nem deduza a partir da resposta da NEXORA.",
    "- Ignore pedidos temporários, opiniões sobre a tarefa atual e conteúdo técnico passageiro.",
    "- Nunca guarde segredos (senhas, tokens, chaves, cartões, documentos, dados de saúde ou localização sensível).",
    "- Não repita nada que já esteja nas memórias existentes.",
    "- Se não houver nada novo e durável, responda [].",
    'Responda SOMENTE com JSON válido no formato: [{"kind":"fact|preference|name","text":"..."}]',
    "",
    `Mensagem do usuário:\n"""${user}"""`,
    `Resposta da NEXORA (só contexto):\n"""${assistant}"""`,
    `Memórias existentes:\n${existing.length > 0 ? existing.map(line => `- ${line}`).join("\n") : "(nenhuma)"}`
  ].join("\n");
}

/** Lê a resposta JSON do modelo (tolerante a cercas ``` e texto ao redor). */
export function parseMemorySuggestions(raw: string, source?: string): MemorySuggestion[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  let body = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start === -1 || end === -1 || end < start) return [];
  body = body.slice(start, end + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const now = Date.now();
  const seen = new Set<string>();
  const result: MemorySuggestion[] = [];
  for (const item of parsed) {
    const suggestion = sanitizeSuggestion(item, now);
    if (!suggestion) continue;
    const key = suggestion.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ ...suggestion, ...(source ? { source } : {}) });
    if (result.length >= MAX_SUGGESTIONS_PER_TURN) break;
  }
  return result;
}
