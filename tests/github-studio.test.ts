import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  applyPushedRemoteFile,
  buildFileCommitChanges,
  defaultCommitMessage,
  filterRemoteFiles,
  hasRemoteChanges,
  type RemoteTreeEntry
} from "../src/devintelligence/githubFileEdit.ts";

const tree: RemoteTreeEntry[] = [
  { path: "src/App.tsx", type: "blob", sha: "1", size: 10 },
  { path: "src", type: "tree", sha: "2", size: 0 },
  { path: "README.md", type: "blob", sha: "3", size: 5 },
  { path: "src/utils/format.ts", type: "blob", sha: "4", size: 7 }
];

test("filterRemoteFiles mostra só arquivos e filtra por caminho", () => {
  const all = filterRemoteFiles(tree, "");
  assert.deepEqual(all.map(item => item.path), ["src/App.tsx", "README.md", "src/utils/format.ts"]);
  const filtered = filterRemoteFiles(tree, "SRC/");
  assert.deepEqual(filtered.map(item => item.path), ["src/App.tsx", "src/utils/format.ts"]);
  assert.deepEqual(filterRemoteFiles(tree, "inexistente"), []);
  assert.equal(filterRemoteFiles(tree, "", 1).length, 1);
});

test("defaultCommitMessage usa a mensagem digitada ou deriva do caminho", () => {
  assert.equal(defaultCommitMessage("src/App.tsx", "  feat: ajustar tela  "), "feat: ajustar tela");
  assert.equal(defaultCommitMessage("src/App.tsx", ""), "edit: src/App.tsx");
  assert.equal(defaultCommitMessage("src/App.tsx", "   "), "edit: src/App.tsx");
});

test("buildFileCommitChanges só gera alteração quando o conteúdo muda", () => {
  const clean = { path: "src/App.tsx", original: "a", content: "a" };
  assert.equal(hasRemoteChanges(clean), false);
  assert.deepEqual(buildFileCommitChanges(clean), []);
  assert.deepEqual(buildFileCommitChanges(null), []);

  const edited = { path: "src/App.tsx", original: "a", content: "b" };
  assert.equal(hasRemoteChanges(edited), true);
  assert.deepEqual(buildFileCommitChanges(edited), [{ path: "src/App.tsx", before: "a", after: "b" }]);
});

test("applyPushedRemoteFile atualiza a base sem descartar edição feita depois", () => {
  const file = { path: "src/App.tsx", original: "a", content: "b" };
  const pushed = applyPushedRemoteFile(file, "b");
  assert.equal(pushed.original, "b");
  assert.equal(pushed.content, "b");
  assert.equal(hasRemoteChanges(pushed), false);

  const newer = { path: "src/App.tsx", original: "a", content: "c" };
  const afterPush = applyPushedRemoteFile(newer, "b");
  assert.equal(afterPush.original, "b");
  assert.equal(afterPush.content, "c");
  assert.equal(hasRemoteChanges(afterPush), true);
});

test("Studio usa o editor remoto com salvamento confirmado", () => {
  const studio = readFileSync(new URL("../src/studio/Studio.tsx", import.meta.url), "utf8");
  assert.match(studio, /connector\.listTree\(ghOwner, ghRepo, ghBranch\)/);
  assert.match(studio, /connector\.readFile\(ghOwner, ghRepo, path, ghBranch\)/);
  assert.match(studio, /buildFileCommitChanges\(remoteFile\)/);
  assert.match(studio, /Salvar no GitHub/);
  assert.match(studio, /Autorizo explicitamente enviar este commit/);
});
