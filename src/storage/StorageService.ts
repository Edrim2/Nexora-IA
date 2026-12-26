import { conversationTitle } from "../ai/history.ts";
import type { ChatMessage } from "../ai/types.ts";
import { EMPTY_PROFILE, sanitizeProfile, type UserProfile } from "./Profile.ts";

export interface StoredConversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface ConversationsState {
  conversations: StoredConversation[];
  activeId: string | null;
}

/** Estado completo da memória (schema versionado, Sprint 4). */
export interface MemoryState {
  version: number;
  conversations: StoredConversation[];
  activeId: string | null;
  profile: UserProfile;
  updatedAt: number;
}

/** Arquivo exportado/importado pelo usuário (conversas + perfil). */
export interface MemoryExport {
  app: "NEXORA-AI";
  exportVersion: number;
  exportedAt: string;
  memory: MemoryState;
}

export const MEMORY_SCHEMA_VERSION = 1;
export const MAX_STORED_CONVERSATIONS = 50;

const MEMORY_KEY = "nexora_memory_v1";
const LEGACY_CONVERSATIONS_KEY = "nexora_conversations_v1"; // Sprint 3

const VALID_ROLES = new Set(["system", "user", "assistant"]);

function sanitizeMessage(value: unknown): ChatMessage | null {
  if (!value || typeof value !== "object") return null;
  const message = value as Partial<ChatMessage>;
  if (!VALID_ROLES.has(message.role as string)) return null;
  if (typeof message.content !== "string") return null;
  return { role: message.role as ChatMessage["role"], content: message.content };
}

function sanitizeConversation(value: unknown): StoredConversation | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<StoredConversation>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (!Array.isArray(raw.messages)) return null;

  const messages = raw.messages
    .map(sanitizeMessage)
    .filter((message): message is ChatMessage => message !== null);
  if (messages.length === 0) return null;

  const now = Date.now();
  return {
    id: raw.id,
    title:
      typeof raw.title === "string" && raw.title.trim()
        ? raw.title
        : conversationTitle(messages),
    messages,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : now
  };
}

function sanitizeConversations(value: unknown): StoredConversation[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(sanitizeConversation)
    .filter((conv): conv is StoredConversation => conv !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_STORED_CONVERSATIONS);
}

/**
 * Valida qualquer objeto em MemoryState (storage, IndexedDB ou importação).
 * Retorna null quando nem a forma básica (lista de conversas) confere.
 */
export function sanitizeMemoryState(value: unknown): MemoryState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<MemoryState>;
  if (!Array.isArray(raw.conversations)) return null;

  const conversations = sanitizeConversations(raw.conversations);
  const activeId =
    typeof raw.activeId === "string" &&
    conversations.some(conv => conv.id === raw.activeId)
      ? raw.activeId
      : conversations[0]?.id ?? null;

  return {
    version: MEMORY_SCHEMA_VERSION,
    conversations,
    activeId,
    profile: sanitizeProfile(raw.profile),
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now()
  };
}

export class StorageService {
  isAvailable(): boolean {
    try {
      const key = "__nexora_storage_test__";
      localStorage.setItem(key, "ok");
      localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }

  set<T>(key: string, value: T): boolean {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  get<T>(key: string): T | null {
    try {
      const value = localStorage.getItem(key);
      return value === null ? null : JSON.parse(value) as T;
    } catch {
      return null;
    }
  }

  remove(key: string): boolean {
    try {
      localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }

  /** Carrega a memória completa; migra a chave da Sprint 3 na primeira vez. */
  loadMemory(): MemoryState {
    const current = sanitizeMemoryState(this.get<unknown>(MEMORY_KEY));
    if (current) return current;

    const legacy = this.get<{ conversations?: unknown; activeId?: unknown }>(
      LEGACY_CONVERSATIONS_KEY
    );
    if (legacy && Array.isArray(legacy.conversations)) {
      const conversations = sanitizeConversations(legacy.conversations);
      const migrated: MemoryState = {
        version: MEMORY_SCHEMA_VERSION,
        conversations,
        activeId:
          typeof legacy.activeId === "string" &&
          conversations.some(conv => conv.id === legacy.activeId)
            ? legacy.activeId
            : conversations[0]?.id ?? null,
        profile: { ...EMPTY_PROFILE },
        updatedAt: Date.now()
      };
      if (this.saveMemory(migrated)) {
        this.remove(LEGACY_CONVERSATIONS_KEY);
      }
      return migrated;
    }

    return {
      version: MEMORY_SCHEMA_VERSION,
      conversations: [],
      activeId: null,
      profile: { ...EMPTY_PROFILE },
      updatedAt: Date.now()
    };
  }

  saveMemory(state: unknown): boolean {
    const clean = sanitizeMemoryState(state);
    if (!clean) return false;
    return this.set(MEMORY_KEY, clean);
  }

  loadProfile(): UserProfile {
    return this.loadMemory().profile;
  }

  saveProfile(profile: unknown): boolean {
    const current = this.loadMemory();
    return this.saveMemory({
      ...current,
      profile: sanitizeProfile(profile),
      updatedAt: Date.now()
    });
  }

  // ---- Compatibilidade com a Sprint 3 (conversas) ----

  loadConversations(): ConversationsState {
    const memory = this.loadMemory();
    return { conversations: memory.conversations, activeId: memory.activeId };
  }

  saveConversations(state: ConversationsState): boolean {
    const current = this.loadMemory();
    return this.saveMemory({
      ...current,
      conversations: state.conversations,
      activeId: state.activeId,
      updatedAt: Date.now()
    });
  }

  clearConversations(): boolean {
    const current = this.loadMemory();
    return this.saveMemory({
      ...current,
      conversations: [],
      activeId: null,
      updatedAt: Date.now()
    });
  }

  clearMemory(): boolean {
    const removedNew = this.remove(MEMORY_KEY);
    const removedLegacy = this.remove(LEGACY_CONVERSATIONS_KEY);
    return removedNew && removedLegacy;
  }

  // ---- Exportar / importar ----

  exportMemory(state: unknown): MemoryExport | null {
    const memory = sanitizeMemoryState(state);
    if (!memory) return null;
    return {
      app: "NEXORA-AI",
      exportVersion: 1,
      exportedAt: new Date().toISOString(),
      memory
    };
  }

  /** Aceita o envelope exportado ({memory: {...}}) ou um MemoryState puro. */
  importMemory(data: unknown): MemoryState | null {
    if (!data || typeof data !== "object") return null;
    const candidate = (data as { memory?: unknown }).memory ?? data;
    return sanitizeMemoryState(candidate);
  }
}
