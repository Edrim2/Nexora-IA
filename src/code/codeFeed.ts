/**
 * Transforma os eventos da sessão Code em uma conversa legível:
 * mensagens da NEXORA, linhas de ferramenta ("Executou ...") e erros.
 * Puro e testável.
 */
import type { CodeLogEvent } from "./codeSession.ts";

export type CodeFeedItem =
  | { kind: "user"; text: string }
  | { kind: "message"; text: string }
  | { kind: "note"; text: string }
  | { kind: "tool"; label: string; text: string; detail?: string }
  | { kind: "verify"; label: string; text: string; detail?: string }
  | { kind: "review"; text: string }
  | { kind: "error"; text: string };

const TOOL_LABELS: Record<string, string> = {
  run: "Executou",
  write: "Escreveu",
  edit: "Editou",
  read: "Leu",
  done: "Concluiu",
  blocked: "Bloqueou"
};

export function parseToolText(text: string): { tool: string; label: string; detail: string } {
  const match = text.match(/^(run|write|edit|read|done|blocked)\s+([\s\S]*)$/);
  const tool = match?.[1] ?? "run";
  const detail = (match?.[2] ?? text).trim();
  return { tool, label: TOOL_LABELS[tool] ?? "Ação", detail };
}

function resultDetail(text: string): string {
  const arrow = text.indexOf("→");
  return arrow === -1 ? text.trim() : text.slice(arrow + 1).trim();
}

export function buildCodeFeed(events: readonly CodeLogEvent[], goal = ""): CodeFeedItem[] {
  const items: CodeFeedItem[] = [];
  const objective = goal.trim();
  let goalAdded = false;

  const addGoal = () => {
    if (!goalAdded && objective) {
      items.push({ kind: "user", text: objective });
      goalAdded = true;
    }
  };

  for (const event of events) {
    const text = (event.text ?? "").trim();
    if (!text) continue;

    if (event.type === "action") {
      addGoal();
      const parsed = parseToolText(text);
      items.push({ kind: "tool", label: parsed.label, text: parsed.detail });
      continue;
    }

    if (event.type === "result") {
      const detail = resultDetail(text);
      const last = items[items.length - 1];
      if (last?.kind === "tool" && !last.detail) {
        last.detail = detail;
      } else {
        items.push({ kind: "note", text: detail });
      }
      continue;
    }

    addGoal();

    if (event.type === "verify") {
      items.push({ kind: "verify", label: "Verificou", text: text.split("\n")[0].slice(0, 160), detail: text });
    } else if (event.type === "review") {
      items.push({ kind: "review", text });
    } else if (event.type === "error") {
      items.push({ kind: "error", text });
    } else if (event.type === "task") {
      items.push({ kind: "note", text });
    } else {
      items.push({ kind: "message", text });
    }
  }

  addGoal();
  return items;
}
