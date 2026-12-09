import test from "node:test";
import assert from "node:assert/strict";
import { encodeWorkspace, decodeWorkspace, normalizeWorkspacePath, workspaceFileName, guestPathToProject } from "../src/studio/linuxWorkspace.ts";

test("normaliza caminhos relativos e bloqueia traversal", () => {
  assert.equal(normalizeWorkspacePath("src/main.ts"), "src/main.ts");
  assert.equal(normalizeWorkspacePath("./src/main.ts"), "src/main.ts");
  assert.equal(normalizeWorkspacePath("src\\main.ts"), "src/main.ts");
  assert.throws(() => normalizeWorkspacePath("../escape.ts"), /Caminho/);
  assert.throws(() => normalizeWorkspacePath("/abs.ts"), /Caminho/);
});

test("converte caminhos do projeto para o filesystem virtual da VM", () => {
  assert.equal(workspaceFileName("src/main.ts"), "/src/main.ts");
  assert.equal(guestPathToProject("/workspace/src/main.ts"), "src/main.ts");
  assert.equal(guestPathToProject("/workspace/README.md"), "README.md");
});

test("encode/decode do workspace com limite de tamanho", () => {
  const files = { "README.md": "# teste\n", "src/main.ts": "export {};\n" };
  const raw = encodeWorkspace(files);
  assert.equal(decodeWorkspace(raw)?.["README.md"], "# teste\n");
  assert.equal(decodeWorkspace("não-json"), null);
  assert.equal(decodeWorkspace(JSON.stringify({ "../escape": "x" })), null);
  assert.throws(() => encodeWorkspace(Object.fromEntries([["k".repeat(3000), "x".repeat(1024 * 1024 * 4)]])) , /tamanho/i);
});
