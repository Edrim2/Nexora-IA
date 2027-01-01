import test from "node:test";
import assert from "node:assert/strict";

import {
  checkJavaScriptSyntax,
  checkHtmlReferences,
  checkInlineScripts,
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

test("checkInlineScripts detecta erro de sintaxe em script inline", () => {
  const html = [
    "<!doctype html><html><body>",
    "<script>",
    "const board = [];",
    "function move(a, b { return a + b; }",
    "</script>",
    "</body></html>"
  ].join("\n");
  const findings = checkInlineScripts("index.html", html);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "error");
  assert.match(findings[0].message, /script inline/i);
  // Aponta para uma linha dentro do HTML (não linha 1 genérica).
  assert.ok(findings[0].line >= 3, `linha esperada >= 3, veio ${findings[0].line}`);
});

test("checkInlineScripts ignora script com src, JSON e JS válido", () => {
  const html = [
    '<script src="game.js"></script>',
    '<script type="application/json">{"a":1}</script>',
    "<script>function ok() { return 1; }</script>"
  ].join("\n");
  assert.deepEqual(checkInlineScripts("index.html", html), []);
});

test("runWebProjectChecks valida HTML autocontido com JS inline quebrado", () => {
  const files = {
    "index.html": "<!doctype html><html><body><script>function f( {}</script></body></html>"
  };
  const lines = webProjectIssueLines(files);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /index\.html/);
  assert.match(lines[0], /sintaxe no script inline/i);
});

test("webProjectIssueLines retorna linhas prontas", () => {
  const lines = webProjectIssueLines({
    "index.html": '<script src="faltando.js"></script>'
  });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /index\.html/);
});
