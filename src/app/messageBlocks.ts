/**
 * Divide uma mensagem em blocos de texto e de código para renderização.
 * Puro (sem React) para poder ser testado com `node --test`.
 */
export type MessageBlock =
  | { type: "text"; text: string }
  | { type: "code"; language: string; code: string };

const FENCE = /```([a-zA-Z0-9+#.-]*)[ \t]*\n?([\s\S]*?)(?:```|$)/g;

export function parseMessageBlocks(text: string): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(FENCE)) {
    const index = match.index ?? 0;
    const before = text.slice(lastIndex, index);
    if (before.trim()) blocks.push({ type: "text", text: before });

    const code = match[2].replace(/\n$/, "");
    if (code.trim()) blocks.push({ type: "code", language: match[1] || "", code });

    lastIndex = index + match[0].length;
  }

  const rest = text.slice(lastIndex);
  if (rest.trim()) blocks.push({ type: "text", text: rest });

  if (blocks.length === 0) blocks.push({ type: "text", text });
  return blocks;
}
