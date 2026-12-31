import test from "node:test";
import assert from "node:assert/strict";

import {
  checkJavaScriptSyntax,
  checkHtmlReferences,
  runWebProjectChecks,
  webProjectIssueLines
} from "../src/devintelligence/webProjectChecks.ts";

test("detecta erro de sintaxe em JS clássico", () => {
  const findings = checkJavaScriptSyntax("game.js", "function f( { return 1; }");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "error");
  assert.match(findings[0].message, /sintaxe/i);
});

test("não aponta erro para JS válido", () => {
  const code = [
    "const board = [];",
    "function move(a, b) { return a + b; }",
    "document.getElementById('x').addEventListener('click', () => move(1, 2));"
  ].join("\n");
  assert.deepEqual(checkJavaScriptSyntax("game.js", code), []);
});

test("ignora módulos ESM e arquivos que não são .js", () => {
  assert.deepEqual(checkJavaScriptSyntax("mod.mjs", "import x from './a.js';"), []);
  assert.deepEqual(checkJavaScriptSyntax("mod.js", "import x from './a.js'; export default x;"), []);
  assert.deepEqual(checkJavaScriptSyntax("styles.css", "body { color: red; }"), []);
});

test("detecta referência local ausente no HTML", () => {
  const files = {
    "index.html": '<link rel="stylesheet" href="style.css"><script src="game.js"></script>',
    "style.css": "body {}",
    "game.js": "console.log(1);"
  };
  assert.deepEqual(checkHtmlReferences(files), []);

  const broken = {
    "index.html": '<script src="game.js"></script>',
    "style.css": "body {}"
  };
  const findings = checkHtmlReferences(broken);
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /game\.js/);
});

test("runWebProjectChecks combina sintaxe e referências", () => {
  const files = {
    "index.html": '<script src="game.js"></script>',
    "game.js": "const x = ;"
  };
  const findings = runWebProjectChecks(files);
  assert.ok(findings.some(f => /sintaxe/i.test(f.message)));
  // game.js existe, então não há referência ausente.
  assert.ok(!findings.some(f => /não foi criado/.test(f.message)));
});

test("webProjectIssueLines retorna linhas prontas", () => {
  const lines = webProjectIssueLines({
    "index.html": '<script src="faltando.js"></script>'
  });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /index\.html/);
});
