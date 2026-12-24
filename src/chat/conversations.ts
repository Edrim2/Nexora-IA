/**
 * Histórico de conversas da NEXORA ("Recentes"). Fica só no dispositivo.
 * Guarda no máximo MAX_CONVERSATIONS conversas, da mais nova para a mais antiga.
 */

import { reportStorageError } from "../app/storageEvents.ts";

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

export interface StoredFile {
  path: string;
  content: string;
  kind: string;
}

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  failures?: string[];
  /** Arquivos criados/alterados pela missão (limitados ao salvar). */
  files?: StoredFile[];
  /** Provedor/modelo que respondeu e tempo (só em respostas da IA). */
  provider?: string;
  model?: string;
  ms?: number;
  /** Evidência da verificação real executada na entrega. */
  verification?: string;
  /** true só quando a missão passou por todos os portões. */
  verified?: boolean;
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

const MAX_FILES = 8;
const MAX_FILE_CONTENT = 60_000;

function sanitizeFiles(value: unknown): StoredFile[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const files = value
    .filter((item): item is StoredFile =>
      !!item && typeof item === "object" &&
      typeof (item as StoredFile).path === "string" &&
      typeof (item as StoredFile).content === "string")
    .slice(0, MAX_FILES)
    .map(item => ({
      path: capText(item.path, 300),
      kind: capText(String(item.kind ?? ""), 20),
      content: capText(item.content, MAX_FILE_CONTENT)
    }));
  return files.length > 0 ? files : undefined;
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
            failures: (m.failures ?? []).slice(0, MAX_SOURCES).map(s => capText(s, 500)),
            provider: typeof m.provider === "string" ? capText(m.provider, 80) : undefined,
            model: typeof m.model === "string" ? capText(m.model, 120) : undefined,
            ms: typeof m.ms === "number" && Number.isFinite(m.ms) ? m.ms : undefined,
            files: sanitizeFiles(m.files)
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
  reportStorageError("Armazenamento cheio: o histórico de conversas foi reduzido/limpo para o app continuar funcionando.");
}

/** Insere ou atualiza uma conversa e devolve a lista ordenada. Não muta a lista original. */
export function upsertConversation(list: readonly Conversation[], conv: Conversation): Conversation[] {
  const others = list.filter(item => item.id !== conv.id);
  return [conv, ...others].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CONVERSATIONS);
}

export function deleteConversation(list: readonly Conversation[], id: string): Conversation[] {
  return list.filter(item => item.id !== id);
}

// ------------------------------------------------------------------- backup

export const CONVERSATIONS_EXPORT_VERSION = 1;

export interface ConversationsBackup {
  app: "nexora";
  version: number;
  exportedAt: number;
  conversations: Conversation[];
}

/** Serializa as conversas para backup (JSON legível). */
export function exportConversations(list: readonly Conversation[], now = Date.now()): string {
  const backup: ConversationsBackup = {
    app: "nexora",
    version: CONVERSATIONS_EXPORT_VERSION,
    exportedAt: now,
    conversations: [...list]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CONVERSATIONS)
  };
  return JSON.stringify(backup, null, 2);
}

function isConversation(value: unknown): value is Conversation {
  if (!value || typeof value !== "object") return false;
  const conv = value as Partial<Conversation>;
  return typeof conv.id === "string" &&
    typeof conv.title === "string" &&
    typeof conv.updatedAt === "number" &&
    Array.isArray(conv.messages);
}

/**
 * Lê um backup e junta com as conversas atuais (sem duplicar id; fica a mais nova).
 * Aceita o formato do app ou uma lista simples de conversas.
 */
export function importConversations(json: string, existing: readonly Conversation[] = []): Conversation[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("Backup inválido: não é JSON.");
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? (parsed as { conversations?: unknown }).conversations
      : null;

  if (!Array.isArray(rawList)) throw new Error("Backup inválido: lista de conversas não encontrada.");

  const imported = rawList
    .filter(isConversation)
    .map(conv => ({
      id: conv.id,
      title: String(conv.title).slice(0, 120),
      updatedAt: Number.isFinite(conv.updatedAt) ? conv.updatedAt : 0,
      messages: conv.messages
        .filter(isStoredMessage)
        .slice(-MAX_MESSAGES_PER_CONVERSATION)
        .map(m => ({
          role: m.role,
          content: typeof m.content === "string" ? m.content.slice(0, MAX_CONTENT_CHARS) : "",
          sources: Array.isArray(m.sources) ? m.sources.slice(0, MAX_SOURCES) : undefined,
          failures: Array.isArray(m.failures) ? m.failures.slice(0, MAX_SOURCES) : undefined,
          provider: typeof m.provider === "string" ? m.provider.slice(0, 80) : undefined,
          model: typeof m.model === "string" ? m.model.slice(0, 120) : undefined,
          ms: typeof m.ms === "number" && Number.isFinite(m.ms) ? m.ms : undefined,
          files: sanitizeFiles(m.files)
        }))
    }));

  if (imported.length === 0) throw new Error("Backup não tem conversas válidas.");

  const byId = new Map<string, Conversation>();
  for (const conv of [...existing, ...imported]) {
    const current = byId.get(conv.id);
    if (!current || conv.updatedAt > current.updatedAt) byId.set(conv.id, conv);
  }

  return [...byId.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CONVERSATIONS);
}


/** Filtra conversas por título ou conteúdo das mensagens. */
export function searchConversations(list: readonly Conversation[], query: string): Conversation[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...list];
  return list.filter(conv =>
    conv.title.toLowerCase().includes(q) ||
    conv.messages.some(message => message.content.toLowerCase().includes(q))
  );
}

/** Converte uma conversa em Markdown para exportar. */
export function conversationToMarkdown(conv: Conversation): string {
  const lines: string[] = [`# ${conv.title}`, ""];
  lines.push(`Exportado em ${new Date().toLocaleString()}`, "");
  for (const message of conv.messages) {
    lines.push(message.role === "assistant" ? "## NEXORA" : "## Você", "");
    lines.push(message.content, "");
    if (message.sources?.length) lines.push(`Fontes: ${message.sources.join(", ")}`, "");
    if (message.failures?.length) lines.push(`Não abriu: ${message.failures.join("; ")}`, "");
  }
  return lines.join("\n").trimEnd() + "\n";
}
