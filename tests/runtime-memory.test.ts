import test from "node:test";
import assert from "node:assert/strict";

import { buildRepoContext, formatRepoMemory, goalTerms } from "../src/runtime/repoContext.ts";
import {
  addRepoMemory,
  clearRepoMemory,
  loadRepoMemory,
  MAX_ENTRIES_PER_REPO,
  repoKey,
  type MemoryStorage
} from "../src/runtime/repoMemory.ts";
import {
  appendAudit,
  clearAudit,
  loadAudit,
  MAX_AUDIT_ENTRIES,
  type AuditStorage
} from "../src/runtime/auditLog.ts";

function fakeStorage(): MemoryStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: key => { data.delete(key); }
  };
}

// ---------------------------------------------------------------- repo context

test("buildRepoContext prioriza arquivos relevantes e respeita orçamento", () => {
  const files: Record<string, string> = {
    "README.md": "# Projeto",
    "package.json": '{"name":"x"}',
    "src/chat/chatService.ts": "export function runChatTurn() { /* chat */ }",
    "src/ai/aiSettings.ts": "export const settings = 1;",
    "src/studio/Studio.tsx": "export default function Studio() {}"
  };

  const context = buildRepoContext(files, "corrigir o chat", { maxFiles: 2, maxChars: 300 });
  assert.equal(context.totalFiles, 5);
  assert.match(context.text, /Árvore do repositório \(5 arquivo/);
  assert.match(context.text, /src\/chat\/chatService\.ts/);
  assert.ok(context.files[0]?.includes("chat"), context.files.join(","));
  assert.ok(context.text.length < 800, `contexto grande demais: ${context.text.length}`);

  const tiny = buildRepoContext(files, "chat", { maxFiles: 1, maxChars: 60 });
  assert.equal(tiny.truncated, true);
});

test("goalTerms ignora palavras comuns", () => {
  const terms = goalTerms("Crie uma função para o chat e corrija o projeto");
  assert.ok(terms.includes("função"), terms.join(","));
  assert.ok(terms.includes("chat"), terms.join(","));
  assert.ok(!terms.includes("corrija")); // verbos de ação comuns não ajudam a ranquear
  assert.ok(!terms.includes("para"));
  assert.ok(!terms.includes("uma"));
});

test("formatRepoMemory resume no máximo 5 entradas", () => {
  assert.equal(formatRepoMemory([]), "");
  const text = formatRepoMemory(Array.from({ length: 7 }, (_, i) => ({ goal: `g${i}`, summary: `s${i}` })));
  assert.match(text, /g0/);
  assert.match(text, /g4/);
  assert.doesNotMatch(text, /g5/);
});

// ------------------------------------------------------------------ repo memory

test("repoMemory guarda por repositório, limita e persiste", () => {
  const storage = fakeStorage();
  const key = repoKey("Edrim2", "Nexora-IA");
  assert.equal(key, "edrim2/nexora-ia");

  for (let i = 0; i < 8; i++) {
    addRepoMemory(key, { goal: `objetivo ${i}`, summary: `resumo ${i}` }, storage);
  }
  const entries = loadRepoMemory(key, storage);
  assert.equal(entries.length, MAX_ENTRIES_PER_REPO);
  assert.equal(entries[0].goal, "objetivo 7"); // mais recente primeiro
  assert.ok(storage.data.size > 0);

  clearRepoMemory(key, storage);
  assert.deepEqual(loadRepoMemory(key, storage), []);
});

test("repoMemory sobrevive a JSON inválido e a storage cheio", () => {
  const storage = fakeStorage();
  storage.data.set("nexora.repo.memory.v1", "isso não é json");
  assert.deepEqual(loadRepoMemory("a/b", storage), []);

  const full: MemoryStorage = {
    getItem: () => null,
    setItem: () => { throw new Error("quota"); },
    removeItem: () => {}
  };
  // Não lança mesmo sem espaço.
  assert.doesNotThrow(() => addRepoMemory("a/b", { goal: "x", summary: "y" }, full));
});

// --------------------------------------------------------------------- audit

test("auditLog acrescenta, limita e limpa", () => {
  const storage = fakeStorage() as AuditStorage;
  for (let i = 0; i < MAX_AUDIT_ENTRIES + 10; i++) {
    appendAudit({ kind: "command", detail: `comando ${i}`, at: i }, storage);
  }
  const entries = loadAudit(storage);
  assert.equal(entries.length, MAX_AUDIT_ENTRIES);
  assert.equal(entries[0].detail, `comando ${MAX_AUDIT_ENTRIES + 9}`);

  clearAudit(storage);
  assert.deepEqual(loadAudit(storage), []);
});

test("auditLog ignora dados corrompidos", () => {
  const storage = fakeStorage();
  storage.data.set("nexora.audit.v1", JSON.stringify([{ at: 1 }, "x", { at: 2, detail: "ok", kind: "mission" }]));
  assert.deepEqual(loadAudit(storage), [{ at: 2, detail: "ok", kind: "mission" }]);
});
