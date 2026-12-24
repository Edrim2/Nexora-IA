import test from "node:test";
import assert from "node:assert/strict";

import {
  fileExtension,
  fileKind,
  fileLabel,
  fileName,
  formatBytes,
  isRunnableHtml
} from "../src/runtime/fileKind.ts";
import {
  changedFiles,
  compactMissionLog,
  filesFromMissionSteps
} from "../src/runtime/missionFiles.ts";

test("fileKind e fileLabel reconhecem os tipos comuns", () => {
  assert.equal(fileKind("index.html"), "html");
  assert.equal(fileKind("src/game.js"), "code");
  assert.equal(fileKind("README.md"), "text");
  assert.equal(fileExtension("a/b/c.TS"), "ts");
  assert.equal(fileLabel("index.html"), "HTML");
  assert.equal(fileLabel("game.js"), "JavaScript");
  assert.equal(fileLabel("sem-extensao"), "Arquivo");
  assert.equal(isRunnableHtml("jogo.htm"), true);
  assert.equal(isRunnableHtml("jogo.js"), false);
  assert.equal(fileName("src/ai/x.ts"), "x.ts");
});

test("formatBytes mostra B, KB e MB", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.00 MB");
});

test("filesFromMissionSteps pega write/edit/patch e redirecionamentos", () => {
  const paths = filesFromMissionSteps([
    { command: "write src/index.html (1200 chars)" },
    { command: "edit src/game.js" },
    { command: "patch src/engine.ts" },
    { command: "printf 'oi' > src/style.css" },
    { command: "echo x >> README.md" },
    { command: "sed -i 's/a/b/g' src/main.ts" },
    { command: "ls -la" }
  ]);
  assert.deepEqual(paths.sort(), [
    "README.md", "src/engine.ts", "src/game.js", "src/index.html", "src/main.ts", "src/style.css"
  ]);
});

test("filesFromMissionSteps ignora caminhos suspeitos e limita", () => {
  const paths = filesFromMissionSteps([
    { command: "echo x > /dev/null" },
    { command: "echo x > ../fora.ts" },
    { command: "echo x > a.ts" }
  ]);
  assert.deepEqual(paths, ["a.ts"]);

  const many = Array.from({ length: 30 }, (_, i) => ({ command: `echo x > f${i}.ts` }));
  assert.equal(filesFromMissionSteps(many, 5).length, 5);
});

test("compactMissionLog separa comandos e erros", () => {
  const log = compactMissionLog([
    { type: "command", text: "ls" },
    { type: "output", text: "saída" },
    { type: "error", text: "falhou" },
    { type: "action", text: "write a.ts" }
  ]);
  assert.deepEqual(log.commands, ["ls", "write a.ts"]);
  assert.deepEqual(log.errors, ["falhou"]);
});

test("changedFiles compara snapshots", () => {
  assert.deepEqual(
    changedFiles({ "a.ts": "1", "b.ts": "2" }, { "a.ts": "1", "b.ts": "3", "c.ts": "4" }),
    ["b.ts", "c.ts"]
  );
  assert.deepEqual(changedFiles({ "a.ts": "1" }, {}), ["a.ts"]);
  assert.deepEqual(changedFiles({}, {}, 5), []);
});
