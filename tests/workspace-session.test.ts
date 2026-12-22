import test from "node:test";
import assert from "node:assert/strict";

import {
  clearWorkspaceSession,
  loadWorkspaceSession,
  saveWorkspaceSession,
  WORKSPACE_SESSION_KEY
} from "../src/runtime/workspaceSession.ts";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

test("salva e carrega a sessão do workspace", () => {
  const storage = fakeStorage();
  saveWorkspaceSession({
    owner: "Edrim2",
    repo: "Nexora-IA",
    branch: "main",
    baseFiles: { "a.ts": "export const a = 1;" }
  }, storage);

  const loaded = loadWorkspaceSession(storage);
  assert.equal(loaded?.owner, "Edrim2");
  assert.equal(loaded?.repo, "Nexora-IA");
  assert.equal(loaded?.branch, "main");
  assert.equal(loaded?.baseFiles["a.ts"], "export const a = 1;");
  assert.ok((loaded?.at ?? 0) > 0);
});

test("não guarda baseFiles gigantes (mas mantém o repositório)", () => {
  const storage = fakeStorage();
  saveWorkspaceSession({
    owner: "a", repo: "b", branch: "main",
    baseFiles: { "grande.ts": "x".repeat(400000) }
  }, storage);

  const loaded = loadWorkspaceSession(storage);
  assert.equal(loaded?.repo, "b");
  assert.deepEqual(loaded?.baseFiles, {});
});

test("limpa a sessão e tolera dados inválidos", () => {
  const storage = fakeStorage();
  saveWorkspaceSession({ owner: "a", repo: "b", branch: "main", baseFiles: {} }, storage);
  clearWorkspaceSession(storage);
  assert.equal(loadWorkspaceSession(storage), null);

  storage.data.set(WORKSPACE_SESSION_KEY, "quebrado");
  assert.equal(loadWorkspaceSession(storage), null);
  storage.data.set(WORKSPACE_SESSION_KEY, JSON.stringify({ owner: "x" }));
  assert.equal(loadWorkspaceSession(storage), null);
});

test("sobrevive a armazenamento cheio", () => {
  const storage = {
    getItem: () => null,
    setItem: () => { throw new Error("quota"); },
    removeItem: () => {}
  };
  assert.doesNotThrow(() => saveWorkspaceSession({ owner: "a", repo: "b", branch: "main", baseFiles: {} }, storage));
});
