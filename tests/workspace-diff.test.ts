import test from "node:test";
import assert from "node:assert/strict";

import { computeWorkspaceChanges, computeWorkspaceDiffs } from "../src/runtime/workspaceDiff.ts";

test("computeWorkspaceChanges detecta criado, alterado e removido", () => {
  const base = { "a.ts": "1", "b.ts": "2", "c.ts": "3" };
  const current = { "a.ts": "1", "b.ts": "22", "d.ts": "4" };

  const changes = computeWorkspaceChanges(base, current);
  assert.deepEqual(changes, [
    { path: "b.ts", before: "2", after: "22" },
    { path: "c.ts", before: "3", after: null },
    { path: "d.ts", before: null, after: "4" }
  ]);
});

test("computeWorkspaceChanges ignora arquivos iguais", () => {
  assert.deepEqual(computeWorkspaceChanges({ "a.ts": "x" }, { "a.ts": "x" }), []);
});

test("computeWorkspaceDiffs gera diff legível e respeita maxFiles", () => {
  const diffs = computeWorkspaceDiffs(
    { "a.ts": "const a = 1;\n", "b.ts": "linha\n" },
    { "a.ts": "const a = 2;\n", "b.ts": "" },
    1
  );
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].path, "a.ts");
  assert.match(diffs[0].diff, /-const a = 1;/);
  assert.match(diffs[0].diff, /\+const a = 2;/);
});
