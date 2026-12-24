import test from "node:test";
import assert from "node:assert/strict";

import { compressToolOutput } from "../src/runtime/outputCompressor.ts";
import { buildRepoMap, fileCentrality } from "../src/runtime/repoMap.ts";
import { buildRepoContext } from "../src/runtime/repoContext.ts";

test("compressToolOutput preserva linhas de erro e deduplica repetição", () => {
  const noisy = [
    "building...",
    ...Array.from({ length: 300 }, () => "compiling chunk"),
    "FATAL: update is not defined",
    "...linha normal",
    "TypeError: cannot read property 'x'",
    "done"
  ].join("\n");

  const compressed = compressToolOutput(noisy, 1500);
  assert.ok(compressed.length <= 1500);
  assert.match(compressed, /FATAL: update is not defined/);
  assert.match(compressed, /TypeError: cannot read property 'x'/);
  assert.match(compressed, /compiling chunk \(x300\)/);
  assert.ok(compressed.length < noisy.length);
});

test("compressToolOutput devolve texto intacto dentro do orçamento", () => {
  assert.equal(compressToolOutput("a\nb\n", 100), "a\nb\n");
  assert.equal(compressToolOutput("", 100), "");
});

test("repoMap prioriza arquivos centrais e mostra dependências", () => {
  const files = {
    "src/main.ts": 'import { atirar } from "./game.js";\nexport function start() { return atirar(); }',
    "src/game.js": 'export function atirar() { return "tiro"; }',
    "README.md": "# projeto"
  };
  const map = buildRepoMap(files, "corrigir atirar no game", { maxChars: 2000 });
  assert.match(map, /Mapa do repositório/);
  assert.match(map, /src\/main\.ts/);
  assert.match(map, /atirar/);
  assert.match(map, /usa src\/game\.js/);

  const graph = new Map([["a.ts", ["b.ts"]], ["b.ts", []], ["c.ts", []]]);
  const centrality = fileCentrality(graph);
  assert.ok((centrality.get("b.ts") ?? 0) > (centrality.get("c.ts") ?? 0));
});

test("buildRepoContext usa o mapa de dependências", () => {
  const files = {
    "src/app.ts": 'import { run } from "./core.js";\nexport function start() { return run(); }',
    "src/core.js": 'export function run() { return 1; }'
  };
  const context = buildRepoContext(files, "corrigir start no app", { maxChars: 6000 });
  assert.match(context.text, /Mapa do repositório/);
  assert.match(context.text, /usa src\/core\.js/);
});
