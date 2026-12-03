/**
 * Histórico de conversas da NEXORA ("Recentes"). Fica só no dispositivo.
 * Guarda no máximo MAX_CONVERSATIONS conversas, da mais nova para a mais antiga.
 */

export const CONVERSATIONS_STORAGE_KEY = "nexora.conversations.v1";
export const MAX_CONVERSATIONS = 30;
export const MAX_MESSAGES_PER_CONVERSATION = 200;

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
    return parsed
      .filter((item): item is Conversation =>
        typeof item === "object" && item !== null &&
        typeof (item as Conversation).id === "string" &&
        Array.isArray((item as Conversation).messages))
      .map(conv => ({ ...conv, messages: conv.messages.filter(isStoredMessage) }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CONVERSATIONS);
  } catch {
    return [];
  }
}

export function saveConversations(list: readonly Conversation[], store: KeyValueStore = defaultStore()): void {
  const trimmed = [...list]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CONVERSATIONS)
    .map(conv => ({ ...conv, messages: conv.messages.slice(-MAX_MESSAGES_PER_CONVERSATION) }));
  store.setItem(CONVERSATIONS_STORAGE_KEY, JSON.stringify(trimmed));
}

/** Insere ou atualiza uma conversa e devolve a lista ordenada. Não muta a lista original. */
export function upsertConversation(list: readonly Conversation[], conv: Conversation): Conversation[] {
  const others = list.filter(item => item.id !== conv.id);
  return [conv, ...others].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
}

export function deleteConversation(list: readonly Conversation[], id: string): Conversation[] {
  return list.filter(item => item.id !== id);
}
