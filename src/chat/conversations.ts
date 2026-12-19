/**
 * Histórico de conversas da NEXORA ("Recentes"). Fica só no dispositivo.
 * Guarda no máximo MAX_CONVERSATIONS conversas, da mais nova para a mais antiga.
 */

export const CONVERSATIONS_STORAGE_KEY = "nexora.conversations.v1";
export const MAX_CONVERSATIONS = 12;
export const MAX_MESSAGES_PER_CONVERSATION = 40;
const MAX_CONTENT_CHARS = 8000;
const MAX_SOURCES = 20;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  failures?: string[];
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: StoredMessage[];
}

function defaultStore(): KeyValueStore {
  const ls = (globalThis as { localStorage?: KeyValueStore }).localStorage;
  if (ls) return ls;
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); }
  };
}

export function newConversationId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function titleFrom(messages: readonly StoredMessage[]): string {
  const first = messages.find(message => message.role === "user")?.content ?? "Nova conversa";
  const clean = first.replace(/\s+/g, " ").trim();
  return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean || "Nova conversa";
}

function isStoredMessage(value: unknown): value is StoredMessage {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (v.role === "user" || v.role === "assistant") && typeof v.content === "string";
}

export function loadConversations(store: KeyValueStore = defaultStore()): Conversation[] {
  try {
    const raw = store.getItem(CONVERSATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list = parsed
      .filter((item): item is Conversation =>
        typeof item === "object" && item !== null &&
        typeof (item as Conversation).id === "string" &&
        Array.isArray((item as Conversation).messages))
      .map(conv => ({
        id: String((conv as Conversation).id),
        title: capText(String((conv as Conversation).title ?? "Conversa"), 80),
        updatedAt: Number((conv as Conversation).updatedAt) || 0,
        messages: (conv as Conversation).messages
          .filter(isStoredMessage)
          .slice(-MAX_MESSAGES_PER_CONVERSATION)
          .map(m => ({
            role: m.role,
            content: capText(m.content ?? "", MAX_CONTENT_CHARS),
            sources: (m.sources ?? []).slice(0, MAX_SOURCES).map(s => capText(s, 500)),
            failures: (m.failures ?? []).slice(0, MAX_SOURCES).map(s => capText(s, 500))
          }))
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CONVERSATIONS);

    // Auto-cura: se o armazenamento antigo estava grande/corrompido, regrava versão enxuta.
    try {
      const rawLen = raw.length;
      const nextRaw = JSON.stringify(list);
      if (rawLen > nextRaw.length * 1.2 || rawLen > 250000) {
        store.setItem(CONVERSATIONS_STORAGE_KEY, nextRaw);
      }
    } catch {
      try { store.removeItem(CONVERSATIONS_STORAGE_KEY); } catch { /* noop */ }
    }

    return list;
  } catch {
    try { store.removeItem(CONVERSATIONS_STORAGE_KEY); } catch { /* noop */ }
    return [];
  }
}

function capText(value: string, max = MAX_CONTENT_CHARS): string {
  if (value.length <= max) return value;
  return value.slice(0, max) + "\n…(conteúdo truncado para economizar armazenamento)";
}

function shrinkConversation(conv: Conversation, messageLimit: number, contentLimit: number): Conversation {
  return {
    ...conv,
    title: capText(conv.title, 80),
    messages: conv.messages.slice(-messageLimit).map(m => ({
      role: m.role,
      content: capText(m.content ?? "", contentLimit),
      sources: (m.sources ?? []).slice(0, MAX_SOURCES).map(s => capText(s, 500)),
      failures: (m.failures ?? []).slice(0, MAX_SOURCES).map(s => capText(s, 500))
    }))
  };
}

export function saveConversations(list: readonly Conversation[], store: KeyValueStore = defaultStore()): void {
  const base = [...list]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CONVERSATIONS)
    .map(conv => shrinkConversation(conv, MAX_MESSAGES_PER_CONVERSATION, MAX_CONTENT_CHARS));

  const attempts: Array<{ list: Conversation[] }> = [
    { list: base },
    { list: base.slice(0, 8).map(c => shrinkConversation(c, 20, 4000)) },
    { list: base.slice(0, 4).map(c => shrinkConversation(c, 10, 2000)) },
    { list: base.slice(0, 1).map(c => shrinkConversation(c, 6, 1200)) }
  ];

  for (const attempt of attempts) {
    try {
      store.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(attempt.list));
      return;
    } catch {
      // tenta versão menor
    }
  }

  // Último recurso: limpa histórico para destravar o app.
  try { store.removeItem(CONVERSATIONS_STORAGE_KEY); } catch { /* noop */ }
}

/** Insere ou atualiza uma conversa e devolve a lista ordenada. Não muta a lista original. */
export function upsertConversation(list: readonly Conversation[], conv: Conversation): Conversation[] {
  const others = list.filter(item => item.id !== conv.id);
  return [conv, ...others].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
}

export function deleteConversation(list: readonly Conversation[], id: string): Conversation[] {
  return list.filter(item => item.id !== id);
}
