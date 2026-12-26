import test from "node:test";
import assert from "node:assert/strict";

import {
  addPendingSuggestions,
  applySuggestionToProfile,
  buildMemoryExtractionPrompt,
  existingMemoryLines,
  loadPendingSuggestions,
  MAX_PENDING_SUGGESTIONS,
  parseMemorySuggestions,
  removePendingSuggestion,
  savePendingSuggestions,
  type MemoryStorage,
  type MemorySuggestion
} from "../src/storage/autoMemory.ts";
import { suggestMemoriesFromTurn } from "../src/chat/autoMemory.ts";
import { EMPTY_PROFILE } from "../src/storage/Profile.ts";

function fakeStore(): MemoryStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: key => { data.delete(key); }
  };
}

test("parseMemorySuggestions lê JSON com cercas, valida e limita a 3", () => {
  const raw = "```json\n" + JSON.stringify([
    { kind: "name", text: "  Edrim2  " },
    { kind: "preference", text: "prefiro respostas curtas" },
    "meu nome é Edrim",
    { kind: "fact", text: "moro em São Paulo" },
    { kind: "fact", text: "ignorado por passar de 3" },
    { kind: "fact", text: "x" }
  ]) + "\n```";
  const parsed = parseMemorySuggestions(raw, "fonte");
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].kind, "name");
  assert.equal(parsed[0].text, "Edrim2");
  assert.equal(parsed[1].kind, "preference");
  assert.equal(parsed[2].text, "meu nome é Edrim");
  assert.equal(parsed[2].kind, "name"); // inferido pelo texto
  assert.equal(parsed[0].source, "fonte");
});

test("parseMemorySuggestions tolera texto ao redor e devolve [] para inválido", () => {
  assert.deepEqual(parseMemorySuggestions("nada de json aqui"), []);
  assert.deepEqual(parseMemorySuggestions(""), []);
  const ok = parseMemorySuggestions('Segue: [{"kind":"fact","text":"gosto de café"}] fim');
  assert.equal(ok.length, 1);
  assert.equal(ok[0].text, "gosto de café");
});

test("addPendingSuggestions ignora repetidas e respeita o teto da fila", () => {
  const store = fakeStore();
  const existing = existingMemoryLines({ ...EMPTY_PROFILE, facts: "moro em São Paulo" });
  const first = addPendingSuggestions([
    { id: "a", kind: "fact", text: "Moro em São Paulo", createdAt: 1 },
    { id: "b", kind: "preference", text: "prefiro respostas curtas", createdAt: 2 }
  ], existing, store);
  assert.equal(first.length, 1);
  assert.equal(first[0].text, "prefiro respostas curtas");

  const again = addPendingSuggestions([
    { id: "c", kind: "preference", text: "Prefiro respostas curtas", createdAt: 3 }
  ], existing, store);
  assert.equal(again.length, 0);
  assert.equal(loadPendingSuggestions(store).length, 1);

  const many: MemorySuggestion[] = Array.from({ length: MAX_PENDING_SUGGESTIONS + 5 }, (_, i) => ({
    id: `id-${i}`, kind: "fact", text: `fato número ${i}`, createdAt: i
  }));
  savePendingSuggestions(many, store);
  assert.equal(loadPendingSuggestions(store).length, MAX_PENDING_SUGGESTIONS);

  removePendingSuggestion("id-24", store);
  assert.equal(loadPendingSuggestions(store).filter(item => item.id === "id-24").length, 0);
});

test("applySuggestionToProfile preenche nome, acrescenta linhas e não duplica", () => {
  const base = { ...EMPTY_PROFILE };
  const named = applySuggestionToProfile(base, { kind: "name", text: "Edrim2" });
  assert.equal(named.name, "Edrim2");

  const withPref = applySuggestionToProfile(named, { kind: "preference", text: "respostas curtas" });
  assert.equal(withPref.preferences, "respostas curtas");
  const duplicate = applySuggestionToProfile(withPref, { kind: "preference", text: "  Respostas   curtas " });
  assert.equal(duplicate.preferences, "respostas curtas");

  const withFact = applySuggestionToProfile(duplicate, { kind: "fact", text: "mora em São Paulo" });
  assert.equal(withFact.facts, "mora em São Paulo");
  const secondFact = applySuggestionToProfile(withFact, { kind: "fact", text: "usa Android" });
  assert.equal(secondFact.facts, "mora em São Paulo\nusa Android");
});

test("buildMemoryExtractionPrompt inclui regras, mensagem e memórias existentes", () => {
  const prompt = buildMemoryExtractionPrompt("eu prefiro café sem açúcar", "Anotado!", ["moro em São Paulo"]);
  assert.match(prompt, /Nunca guarde segredos/);
  assert.match(prompt, /eu prefiro café sem açúcar/);
  assert.match(prompt, /moro em São Paulo/);
  assert.match(prompt, /"kind"/);
});

test("suggestMemoriesFromTurn grava pendências e ignora falhas do modelo", async () => {
  const store = fakeStore();
  const pendingStore = fakeStore();
  const profile = { ...EMPTY_PROFILE, name: "Edrim2", facts: "moro em São Paulo" };

  const added = await suggestMemoriesFromTurn(
    "eu prefiro respostas curtas e uso Android",
    "Entendido!",
    {
      profile,
      pendingStore,
      generate: async () => JSON.stringify([
        { kind: "preference", text: "prefiro respostas curtas" },
        { kind: "fact", text: "Moro em São Paulo" }, // já está no perfil
        { kind: "fact", text: "usa Android" }
      ])
    }
  );
  assert.equal(added.length, 2);
  assert.deepEqual(added.map(item => item.text), ["prefiro respostas curtas", "usa Android"]);
  assert.equal(loadPendingSuggestions(pendingStore).length, 2);

  const failed = await suggestMemoriesFromTurn("mensagem qualquer aqui", "ok", {
    profile,
    pendingStore,
    generate: async () => { throw new Error("sem rede"); }
  });
  assert.deepEqual(failed, []);

  const short = await suggestMemoriesFromTurn("oi", "olá", {
    profile,
    pendingStore,
    generate: async () => { throw new Error("não deveria chamar"); }
  });
  assert.deepEqual(short, []);
  void store;
});
