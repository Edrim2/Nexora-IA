// Histórico enxuto enviado ao modelo.
// A conversa completa fica salva no aparelho, mas só as últimas mensagens
// (com tamanho limitado) vão na requisição — modelo pequeno responde mais
// rápido e não estoura a janela de contexto. Mesma ideia do trimHistory
// do BLOCKFIRE (src/nexora/local-ai.js).

import type { ChatMessage } from "./types";

export const HISTORY_MAX_ENTRIES = 10;
export const HISTORY_MAX_CHARS = 4000;

const VALID_ROLES = new Set(["system", "user", "assistant"]);

/**
 * Mantém só as últimas `maxEntries` mensagens válidas, cada uma truncada em
 * `maxChars`. Nunca lança: entrada inválida vira lista vazia.
 */
export function trimHistory(
  history: readonly ChatMessage[] | null | undefined,
  maxEntries = HISTORY_MAX_ENTRIES,
  maxChars = HISTORY_MAX_CHARS
): ChatMessage[] {
  if (!Array.isArray(history)) return [];

  return history
    .filter(
      message =>
        !!message &&
        VALID_ROLES.has(message.role) &&
        typeof message.content === "string"
    )
    .slice(-Math.max(0, maxEntries))
    .map(message => ({
      role: message.role,
      content: message.content.slice(0, Math.max(0, maxChars))
    }));
}

/** Título curto de conversa a partir da primeira mensagem do usuário. */
export function conversationTitle(messages: readonly ChatMessage[]): string {
  const firstUser = messages.find(message => message.role === "user");
  const text = firstUser?.content.trim().replace(/\s+/g, " ") || "";
  if (!text) return "Nova conversa";
  return text.length > 42 ? `${text.slice(0, 42)}…` : text;
}

/** Id de conversa novo (UUID quando disponível, fallback com timestamp). */
export function newConversationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
