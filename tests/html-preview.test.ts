import test from "node:test";
import assert from "node:assert/strict";

import { htmlAssetStatus, inlineHtmlAssets, missingReferencedAssets, resolveRelative } from "../src/runtime/htmlPreview.ts";

const files: Record<string, string> = {
  "projeto/index.html": "<h1>oi</h1>",
  "projeto/style.css": "body { background: #000; }",
  "projeto/script.js": "console.log('rodando');",
  "projeto/lib/extra.js": "console.log('extra');"
};

test("resolveRelative resolve caminhos relativos à pasta do HTML", () => {
  assert.equal(resolveRelative("projeto/index.html", "style.css"), "projeto/style.css");
  assert.equal(resolveRelative("projeto/index.html", "./script.js"), "projeto/script.js");
  assert.equal(resolveRelative("a/b/index.html", "../style.css"), "a/style.css");
  assert.equal(resolveRelative("index.html", "app.js"), "app.js");
  assert.equal(resolveRelative("a/index.html", "https://cdn/x.js"), "");
  assert.equal(resolveRelative("a/index.html", "data:text/javascript,1"), "");
});

test("inlineHtmlAssets embute CSS e JS locais", () => {
  const html = [
    "<!DOCTYPE html>",
    '<link rel="stylesheet" href="style.css">',
    '<canvas id="game"></canvas>',
    '<script src="script.js"></script>'
  ].join("\n");

  const result = inlineHtmlAssets(html, "projeto/index.html", files);
  assert.match(result, /<style>\nbody \{ background: #000; \}\n<\/style>/);
  assert.match(result, /<script>\nconsole\.log\('rodando'\);\n<\/script>/);
  assert.doesNotMatch(result, /href="style\.css"/);
  assert.doesNotMatch(result, /src="script\.js"/);
  assert.match(result, /<canvas id="game">/);
});

test("inlineHtmlAssets mantém referências externas ou ausentes", () => {
  const html = [
    '<link rel="stylesheet" href="https://cdn.com/x.css">',
    '<script src="nao-existe.js"></script>',
    '<link rel="icon" href="favicon.png">'
  ].join("\n");

  const result = inlineHtmlAssets(html, "index.html", {});
  assert.equal(result, html);
});

test("inlineHtmlAssets lida com subpastas e script já inline", () => {
  const html = '<script src="lib/extra.js"></script><script>console.log("inline")</script>';
  const result = inlineHtmlAssets(html, "projeto/index.html", files);
  assert.match(result, /console\.log\('extra'\)/);
  assert.match(result, /console\.log\("inline"\)/);
});

test("htmlAssetStatus separa arquivos encontrados e ausentes", () => {
  const html = '<link rel="stylesheet" href="style.css"><script src="faltando.js"></script><script src="script.js"></script>';
  const status = htmlAssetStatus(html, "projeto/index.html", files);
  assert.deepEqual(status.embedded.sort(), ["script.js", "style.css"]);
  assert.deepEqual(status.missing, ["faltando.js"]);

  assert.deepEqual(htmlAssetStatus(html, "projeto/index.html", {}).missing.sort(), ["faltando.js", "script.js", "style.css"]);
});

test("missingReferencedAssets lista CSS/JS que faltam na entrega", () => {
  const html = [{ path: "projeto/index.html", content: '<link rel="stylesheet" href="style.css"><script src="game.js"></script>' }];
  assert.deepEqual(missingReferencedAssets(html).sort(), ["game.js", "style.css"]);

  const complete = [
    ...html,
    { path: "projeto/style.css", content: "body{}" },
    { path: "projeto/game.js", content: "console.log(1)" }
  ];
  assert.deepEqual(missingReferencedAssets(complete), []);

  // Arquivo que já existia no workspace conta como disponível.
  assert.deepEqual(missingReferencedAssets(html, { "projeto/style.css": "x", "projeto/game.js": "y" }), []);
});
