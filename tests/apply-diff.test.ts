import test from "node:test";
import assert from "node:assert/strict";

import {
  applyDiff, applyEdit, parseMissionActions, parseSearchReplaceBlocks
} from "../src/runtime/missionActions.ts";

test("parseSearchReplaceBlocks extrai blocos Aider/Cline", () => {
  const text = [
    "<<<<<<< SEARCH",
    "function atirar() { return false; }",
    "=======",
    "function atirar() { return true; }",
    ">>>>>>> REPLACE"
  ].join("\n");
  assert.deepEqual(parseSearchReplaceBlocks(text), [{
    search: "function atirar() { return false; }",
    replace: "function atirar() { return true; }"
  }]);
});

test("write com blocos SEARCH/REPLACE vira patch cirúrgico", () => {
  const parsed = parseMissionActions(JSON.stringify({
    tool: "write",
    path: "src/game.js",
    content: "<<<<<<< SEARCH\nconst vidas = 1;\n=======\nconst vidas = 3;\n>>>>>>> REPLACE"
  }));
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.actions[0].tool, "patch");
  assert.deepEqual(parsed.actions[0].hunks, [{ search: "const vidas = 1;", replace: "const vidas = 3;" }]);
});

test("patch action aceita vários hunks", () => {
  const parsed = parseMissionActions(JSON.stringify({
    tool: "patch",
    path: "src/game.js",
    hunks: [
      { search: "const hp = 1;", replace: "const hp = 100;" },
      { search: "const speed = 1;", replace: "const speed = 5;" }
    ]
  }));
  assert.equal(parsed.actions[0].tool, "patch");
  assert.equal(parsed.actions[0].hunks.length, 2);
});

test("applyDiff aplica hunks em sequência e aborta sem gravar em caso de falha", () => {
  const original = "const hp = 1;\nconst speed = 1;\n";
  const ok = applyDiff(original, [
    { search: "const hp = 1;", replace: "const hp = 100;" },
    { search: "const speed = 1;", replace: "const speed = 5;" }
  ]);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.content, "const hp = 100;\nconst speed = 5;\n");

  const bad = applyDiff(original, [
    { search: "const hp = 1;", replace: "const hp = 100;" },
    { search: "inexistente", replace: "x" }
  ]);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /hunk #2/);
});

test("applyEdit continua exigindo ocorrência única", () => {
  assert.equal(applyEdit("a\na\n", "a", "b").ok, false);
  assert.equal(applyEdit("a\nb\n", "a", "b").ok, true);
});
