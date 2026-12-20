/**
 * Histórico do chat com resumo: em vez de simplesmente descartar mensagens
 * antigas, guarda um resumo curto delas para a IA não perder o fio.
 */
import type { ChatMessage } from "../ai/types.ts";

export interface HistoryOptions {
  maxEntries?: number;
  maxCharsPerMessage?: number;
  maxSummaryChars?: number;
}

const DEFAULTS: Required<HistoryOptions> = {
  maxEntries: 12,
  maxCharsPerMessage: 4000,
  maxSummaryChars: 1200
};

function firstLine(text: string, max = 140): string {
  const line = (text ?? "").split("\n").find(item => item.trim().length > 0) ?? "";
  return line.trim().slice(0, max);
}

/** Resumo compacto das mensagens que sairiam do histórico. */
export function summarizeDropped(messages: readonly ChatMessage[], maxChars: number): string {
  const parts: string[] = [];
  let used = 0;

  for (const message of messages) {
    const piece = `${message.role}: ${firstLine(message.content)}`;
    if (used + piece.length + 2 > maxChars) break;
    parts.push(piece);
    used += piece.length + 2;
  }

  return parts.join(" | ");
}

/**
 * Mantém as últimas `maxEntries` mensagens e troca as anteriores por um resumo.
 * Sem mensagens descartadas, o resultado é o histórico normal.
 */
export function trimHistoryWithSummary(
  history: readonly ChatMessage[],
  options: HistoryOptions = {}
): ChatMessage[] {
  const config = { ...DEFAULTS, ...options };
  const recent = history.slice(-config.maxEntries).map(message => ({
    role: message.role,
    content: message.content.length > config.maxCharsPerMessage
      ? message.content.slice(0, config.maxCharsPerMessage) + "…"
      : message.content
  }));

  const dropped = history.slice(0, -config.maxEntries);
  if (dropped.length === 0) return recent;

  const summary = summarizeDropped(dropped, config.maxSummaryChars);
  if (!summary) return recent;

  return [
    { role: "system", content: `Resumo do histórico anterior (mensagens antigas, não repita literalmente): ${summary}` },
    ...recent
  ];
}

/** Compatível com o contrato antigo: corta e limita cada mensagem. */
export function trimHistory(
  history: readonly ChatMessage[],
  maxEntries = 12,
  maxCharsPerMessage = 4000
): ChatMessage[] {
  return history.slice(-maxEntries).map(message => ({
    role: message.role,
    content: message.content.length > maxCharsPerMessage
      ? message.content.slice(0, maxCharsPerMessage) + "…"
      : message.content
  }));
}
