import test from "node:test";
import assert from "node:assert/strict";

import {
  buildProbeScript,
  describeProbe,
  injectProbe,
  parseProbeMessage,
  PROBE_MARKER
} from "../src/runtime/gameProbe.ts";

test("injectProbe coloca o script no início do head (antes do jogo)", () => {
  const html = "<html><head><title>x</title><script src=\"game.js\"></script></head><body><canvas></canvas></body></html>";
  const result = injectProbe(html);
  assert.ok(result.indexOf("__nexoraProbe") < result.indexOf("game.js"));
  assert.ok(result.indexOf("__nexoraProbe") < result.indexOf("<canvas"));

  const withoutHead = injectProbe("<body><canvas></canvas></body>");
  assert.ok(withoutHead.indexOf("__nexoraProbe") < withoutHead.indexOf("<canvas"));

  const bare = injectProbe("<canvas></canvas>");
  assert.match(bare, /^<script>[\s\S]*<\/script><canvas>/);
});

test("buildProbeScript captura erros, conta quadros, amostra canvas e simula controles", () => {
  const script = buildProbeScript();
  assert.match(script, /addEventListener\("error"/);
  assert.match(script, /unhandledrejection/);
  assert.match(script, /getImageData/);
  assert.match(script, /KeyboardEvent/);
  assert.match(script, /MouseEvent/);
  assert.match(script, /postMessage/);
  assert.match(script, new RegExp(PROBE_MARKER));
  assert.doesNotThrow(() => new Function(script.replace(/^<script>|<\/script>$/g, "")));
});

test("parseProbeMessage valida e limita", () => {
  assert.deepEqual(
    parseProbeMessage({ [PROBE_MARKER]: true, frames: 12.9, errors: ["a", 1, "b"] }),
    { frames: 12, errors: ["a", "b"] }
  );
  const full = parseProbeMessage({
    [PROBE_MARKER]: true,
    frames: 60,
    errors: [],
    canvas: { width: 800, height: 600, distinctColors: 14, nonBlank: 40 },
    input: { simulated: true, started: true, changedAfterInput: true },
    scoreText: "Pontos: 10"
  });
  assert.deepEqual(full?.canvas, { width: 800, height: 600, distinctColors: 14, nonBlank: 40 });
  assert.deepEqual(full?.input, { simulated: true, started: true, changedAfterInput: true });
  assert.equal(full?.scoreText, "Pontos: 10");
  assert.equal(parseProbeMessage({ outro: true }), null);
  assert.equal(parseProbeMessage(null), null);
  assert.equal(parseProbeMessage("x"), null);
});

test("describeProbe dá veredito honesto sobre jogabilidade", () => {
  assert.equal(describeProbe(null), "Executando teste de jogo…");
  assert.match(describeProbe({ frames: 0, errors: [] }), /Nenhum quadro/);
  assert.match(describeProbe({ frames: 3, errors: ["update is not defined"] }), /Erro no jogo: update is not defined/);
  assert.match(describeProbe({
    frames: 30, errors: [],
    canvas: { width: 800, height: 600, distinctColors: 12, nonBlank: 50 },
    input: { simulated: true, started: true, changedAfterInput: true },
    scoreText: "Pontos: 5"
  }), /Jogável: 30 quadros.*respondeu aos controles.*Pontos: 5/);
  assert.match(describeProbe({
    frames: 30, errors: [],
    canvas: { width: 800, height: 600, nonBlank: 0 }
  }), /Canvas está vazio/);
  assert.match(describeProbe({
    frames: 30, errors: [],
    input: { simulated: true, started: false, changedAfterInput: false }
  }), /não confirmada/);
});
