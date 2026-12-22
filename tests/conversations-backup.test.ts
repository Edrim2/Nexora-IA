import test from "node:test";
import assert from "node:assert/strict";

import {
  conversationToMarkdown,
  exportConversations,
  importConversations,
  MAX_CONVERSATIONS,
  searchConversations,
  type Conversation
} from "../src/chat/conversations.ts";

function conversation(id: string, updatedAt: number, content = "oi"): Conversation {
  return {
    id,
    title: `Conversa ${id}`,
    updatedAt,
    messages: [
      { role: "user", content },
      { role: "assistant", content: `resposta ${id}`, sources: ["https://exemplo.com"] }
    ]
  };
}

test("exporta e importa conversas em ciclo completo", () => {
  const original = [conversation("a", 1), conversation("b", 2, "segunda")];
  const json = exportConversations(original, 123);

  const parsed = JSON.parse(json) as { app: string; version: number; conversations: Conversation[] };
  assert.equal(parsed.app, "nexora");
  assert.equal(parsed.version, 1);
  assert.equal(parsed.conversations.length, 2);

  const restored = importConversations(json, []);
  assert.deepEqual(restored.map(c => c.id), ["b", "a"]);
  assert.equal(restored[0].messages[1].content, "resposta b");
  assert.deepEqual(restored[0].messages[1].sources, ["https://exemplo.com"]);
});

test("importa mesclando sem duplicar id e mantém a conversa mais nova", () => {
  const existing = [conversation("a", 10, "antiga"), conversation("b", 5)];
  const backup = exportConversations([conversation("a", 20, "nova"), conversation("c", 15)]);

  const merged = importConversations(backup, existing);
  assert.deepEqual(merged.map(c => c.id).sort(), ["a", "b", "c"]);
  const a = merged.find(c => c.id === "a");
  assert.equal(a?.messages[0].content, "nova");
  assert.equal(a?.updatedAt, 20);
});

test("importa lista simples de conversas e limita o total", () => {
  const list = Array.from({ length: MAX_CONVERSATIONS + 10 }, (_, i) => conversation(`c${i}`, i));
  const merged = importConversations(JSON.stringify(list), []);
  assert.equal(merged.length, MAX_CONVERSATIONS);
  assert.equal(merged[0].id, `c${MAX_CONVERSATIONS + 9}`);
});

test("importação inválida falha com mensagem clara", () => {
  assert.throws(() => importConversations("não é json"), /não é JSON/);
  assert.throws(() => importConversations(JSON.stringify({ foo: 1 })), /lista de conversas não encontrada/);
  assert.throws(() => importConversations(JSON.stringify([{ id: 1 }])), /conversas válidas/);
});

test("searchConversations filtra por título e conteúdo", () => {
  const list = [conversation("a", 2, "xadrez em javascript"), conversation("b", 1, "receita de bolo")];
  assert.deepEqual(searchConversations(list, "xadrez").map(c => c.id), ["a"]);
  assert.deepEqual(searchConversations(list, "Receita").map(c => c.id), ["b"]);
  assert.equal(searchConversations(list, "   ").length, 2);
  assert.equal(searchConversations(list, "nada disso").length, 0);
});

test("conversationToMarkdown exporta título, papéis e fontes", () => {
  const md = conversationToMarkdown(conversation("a", 1, "pergunta"));
  assert.match(md, /^# Conversa a/);
  assert.match(md, /## Você/);
  assert.match(md, /## NEXORA/);
  assert.match(md, /pergunta/);
  assert.match(md, /Fontes: https:\/\/exemplo\.com/);
});

test("backup preserva metadados da resposta (provedor, modelo, tempo)", () => {
  const withMeta: Conversation = {
    ...conversation("m", 3),
    messages: [
      { role: "user", content: "oi" },
      { role: "assistant", content: "olá", provider: "GitHub Copilot", model: "gpt-4o", ms: 1234 }
    ]
  };

  const restored = importConversations(exportConversations([withMeta]), []);
  assert.equal(restored[0].messages[1].provider, "GitHub Copilot");
  assert.equal(restored[0].messages[1].model, "gpt-4o");
  assert.equal(restored[0].messages[1].ms, 1234);
});

test("backup preserva arquivos entregues e limita o conteúdo", () => {
  const withFiles: Conversation = {
    ...conversation("f", 1),
    messages: [{ role: "assistant", content: "feito", files: [{ path: "index.html", content: "<h1>x</h1>", kind: "html" }] }]
  };
  const restored = importConversations(exportConversations([withFiles]), []);
  assert.equal(restored[0].messages[0].files?.[0].path, "index.html");
  assert.equal(restored[0].messages[0].files?.[0].kind, "html");

  const huge: Conversation = {
    ...conversation("g", 2),
    messages: [{ role: "assistant", content: "x", files: [{ path: "a.js", content: "y".repeat(100000), kind: "code" }] }]
  };
  const restoredHuge = importConversations(exportConversations([huge]), []);
  const content = restoredHuge[0].messages[0].files?.[0].content ?? "";
  assert.ok(content.length < 60200, String(content.length));
  assert.match(content, /truncado/);
});
