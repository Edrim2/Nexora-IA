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

test("buildProbeScript captura erros e conta quadros", () => {
  const script = buildProbeScript();
  assert.match(script, /addEventListener\("error"/);
  assert.match(script, /unhandledrejection/);
  assert.match(script, /postMessage/);
  assert.match(script, new RegExp(PROBE_MARKER));
});

test("parseProbeMessage valida e limita", () => {
  assert.deepEqual(
    parseProbeMessage({ [PROBE_MARKER]: true, frames: 12.9, errors: ["a", 1, "b"] }),
    { frames: 12, errors: ["a", "b"] }
  );
  assert.deepEqual(parseProbeMessage({ [PROBE_MARKER]: true }), { frames: 0, errors: [] });
  assert.equal(parseProbeMessage({ outro: true }), null);
  assert.equal(parseProbeMessage(null), null);
  assert.equal(parseProbeMessage("x"), null);
});

test("describeProbe explica o estado", () => {
  assert.equal(describeProbe(null), "Executando…");
  assert.match(describeProbe({ frames: 0, errors: [] }), /nenhum quadro/);
  assert.match(describeProbe({ frames: 30, errors: [] }), /30 quadros, sem erros/);
  assert.match(describeProbe({ frames: 3, errors: ["update is not defined"] }), /Erro no jogo: update is not defined/);
});
