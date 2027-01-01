import test from "node:test";
import assert from "node:assert/strict";

import {
  extractHtmlDocument,
  extractContinuationCode,
  mergeCodeContinuation,
  isCompleteHtml,
  runWebBuildMission,
  type WebBuildAi
} from "../src/runtime/webBuildMission.ts";

const CHESS_HTML = [
  "<!doctype html>",
  '<html lang="pt-BR"><head><meta charset="utf-8"><title>Xadrez</title>',
  "<style>body{font-family:sans-serif}#board{display:grid;grid-template-columns:repeat(8,48px)}</style>",
  "</head><body>",
  '<h1>Xadrez</h1><div id="board"></div><button id="reset">Reiniciar</button>',
  "<script>",
  "const files = ['a','b','c','d','e','f','g','h'];",
  "function createBoard(){ return Array.from({length:64}, (_, i) => ({ square: i, piece: null })); }",
  "function legalMove(board, from, to){ return from !== to && to >= 0 && to < 64; }",
  "function render(board){ const el = document.getElementById('board'); if (el) el.textContent = board.length; }",
  "const state = createBoard(); render(state);",
  "document.getElementById('reset').addEventListener('click', () => render(createBoard()));",
  "</script></body></html>"
].join("\n");

function fakeWorkspace() {
  const writes = new Map<string, string>();
  return {
    writes,
    workspace: {
      read: async (path: string) => writes.get(path) ?? "",
      write: async (path: string, content: string) => { writes.set(path, content); }
    }
  };
}

function scriptedAi(handler: (prompt: string) => string | Promise<string>): WebBuildAi {
  return { generate: async (prompt: string) => handler(prompt) };
}

test("extractHtmlDocument extrai documento de cerca e detecta completude", () => {
  const fenced = "texto antes\n```html\n" + CHESS_HTML + "\n```\ndepois";
  const html = extractHtmlDocument(fenced);
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<\/html>$/i);
  assert.equal(isCompleteHtml(html), true);

  const truncated = "```html\n<!doctype html><html><body><script>function a(){}";
  const partial = extractHtmlDocument(truncated);
  assert.match(partial, /<!doctype html>/i);
  assert.equal(isCompleteHtml(partial), false);
});

test("mergeCodeContinuation remove linhas repetidas e concatena", () => {
  const prev = ["linha1", "linha2", "linha3"].join("\n");
  const chunk = ["linha2", "linha3", "linha4", "linha5"].join("\n");
  const merged = mergeCodeContinuation(prev, chunk);
  assert.equal(merged, ["linha1", "linha2", "linha3", "linha4", "linha5"].join("\n"));

  const charOverlap = mergeCodeContinuation(
    "function abc() { const value = compute(1); return value; }",
    " const value = compute(1); return value; }function next(){}"
  );
  assert.match(charOverlap, /function next/);
  assert.equal((charOverlap.match(/compute\(1\)/g) ?? []).length, 1, "trecho repetido não pode duplicar");
});

test("extractContinuationCode remove cerca e prosa introdutória", () => {
  assert.equal(extractContinuationCode("```js\nconst x = 1;\n```"), "const x = 1;");
  assert.equal(extractContinuationCode("Aqui está a continuação:\nconst y = 2;"), "const y = 2;");
});

test("runWebBuildMission entrega HTML único válido e grava no workspace", async () => {
  const { workspace, writes } = fakeWorkspace();
  const ai = scriptedAi(() => "```html\n" + CHESS_HTML + "\n```");

  const result = await runWebBuildMission({
    goal: "Crie um jogo de xadrez completo em HTML",
    ai,
    workspace
  });

  assert.equal(result.ok, true, result.issues.join(" | "));
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].path, "index.html");
  assert.match(result.files[0].content, /Xadrez/);
  assert.ok(writes.has("index.html"));
  assert.match(result.verification, /OK/);
  assert.ok(result.result.steps.length >= 1);
});

test("runWebBuildMission continua resposta cortada até fechar o HTML", async () => {
  const { workspace } = fakeWorkspace();
  let calls = 0;
  const ai = scriptedAi(prompt => {
    calls++;
    if (prompt.includes("INCOMPLETO")) {
      return [
        "function segundaParte() { return 42; }",
        "</script></body></html>"
      ].join("\n");
    }
    // Primeira resposta: cortada no meio, sem </html>.
    return [
      "<!doctype html><html><body><script>",
      "function primeiraParte() { return 1; }"
    ].join("\n");
  });

  const result = await runWebBuildMission({
    goal: "Crie um jogo da velha em HTML",
    ai,
    workspace
  });

  assert.equal(result.ok, true, result.issues.join(" | "));
  assert.ok(calls >= 2, "deve ter chamado continuação");
  const html = result.files[0].content;
  assert.match(html, /primeiraParte/);
  assert.match(html, /segundaParte/);
  assert.match(html, /<\/html>/i);
});

test("runWebBuildMission gera asset referenciado que faltava (game.js)", async () => {
  const { workspace, writes } = fakeWorkspace();
  const htmlComReferencia = [
    "<!doctype html><html><head>",
    '<link rel="stylesheet" href="styles.css">',
    "</head><body>",
    '<div id="board"></div>',
    '<script src="game.js"></script>',
    "</body></html>"
  ].join("\n");

  const ai = scriptedAi(prompt => {
    if (prompt.includes("referencia o arquivo styles.css")) {
      return "```css\n#board { display: grid; }\n```";
    }
    if (prompt.includes("referencia o arquivo game.js")) {
      return "```js\nconst board = [];\nfunction jogar(casa) { board.push(casa); return board.length; }\n```";
    }
    return "```html\n" + htmlComReferencia + "\n```";
  });

  const result = await runWebBuildMission({
    goal: "Crie um jogo de xadrez em HTML",
    ai,
    workspace
  });

  assert.equal(result.ok, true, result.issues.join(" | "));
  const paths = result.files.map(file => file.path).sort();
  assert.deepEqual(paths, ["game.js", "index.html", "styles.css"]);
  assert.ok(writes.has("game.js"));
  assert.ok(writes.has("styles.css"));
});

test("runWebBuildMission repara erro de sintaxe no script inline", async () => {
  const { workspace } = fakeWorkspace();
  const broken = "<!doctype html><html><body><script>function broken( { return 1; }</script></body></html>";
  const fixed = [
    "<!doctype html><html><body><div id='b'></div><script>",
    "function broken(x) { return x + 1; }",
    "broken(1);",
    "</script></body></html>"
  ].join("\n");

  let repairCalls = 0;
  const ai = scriptedAi(prompt => {
    if (prompt.includes("Problemas encontrados")) {
      repairCalls++;
      return "```html\n" + fixed + "\n```";
    }
    return "```html\n" + broken + "\n```";
  });

  const result = await runWebBuildMission({
    goal: "Crie um jogo da velha em HTML",
    ai,
    workspace
  });

  assert.ok(repairCalls >= 1, "deve ter rodado reparo");
  assert.equal(result.ok, true, result.issues.join(" | "));
  assert.match(result.files[0].content, /function broken\(x\)/);
});

test("runWebBuildMission transmite o código gerado em eventos code ao vivo", async () => {
  const { workspace } = fakeWorkspace();
  const codeEvents: Array<{ file?: string; reset?: boolean; text: string }> = [];

  const ai: WebBuildAi = {
    async generate(prompt, options) {
      if (prompt.includes("Pedido do usuário")) {
        options?.onToken?.("<!doctype html><html><body><script>");
        options?.onToken?.("function ok() { return 1; }</script></body></html>");
        return "```html\n" + CHESS_HTML + "\n```";
      }
      return "OK";
    }
  };

  const result = await runWebBuildMission({
    goal: "Crie um jogo da velha em HTML",
    ai,
    workspace,
    onEvent: event => {
      if (event.type === "code") {
        codeEvents.push({ file: event.file, reset: event.reset, text: event.text });
      }
    }
  });

  assert.equal(result.ok, true, result.issues.join(" | "));
  assert.ok(codeEvents.length >= 2, "deve emitir reset e pelo menos um delta");
  const start = codeEvents[0];
  assert.equal(start.reset, true);
  assert.equal(start.file, "index.html");
  const streamed = codeEvents.map(event => event.text).join("");
  assert.match(streamed, /<!doctype html>/i);
  assert.match(streamed, /function ok/);
});

test("runWebBuildMission devolve falha honesta quando a IA quebra", async () => {
  const { workspace } = fakeWorkspace();
  const ai = scriptedAi(() => { throw new Error("network down"); });
  const result = await runWebBuildMission({
    goal: "Crie um jogo em HTML",
    ai,
    workspace
  });
  assert.equal(result.ok, false);
  assert.match(result.summary, /network down/);
  assert.equal(result.files.length, 0);
});
