import test from "node:test";
import assert from "node:assert/strict";

import { buildDeliveryReviewPrompt, parseDeliveryReview } from "../src/runtime/deliveryReview.ts";

const files = [
  { path: "index.html", content: '<canvas id="c"></canvas><script src="game.js"></script>' },
  { path: "game.js", content: "const ctx = document.getElementById('c').getContext('2d');" }
];

test("buildDeliveryReviewPrompt inclui arquivos e instruções", () => {
  const prompt = buildDeliveryReviewPrompt(files);
  assert.match(prompt, /--- index\.html ---/);
  assert.match(prompt, /--- game\.js ---/);
  assert.match(prompt, /primeira linha exatamente OK/);
});

test("buildDeliveryReviewPrompt respeita o orçamento", () => {
  const prompt = buildDeliveryReviewPrompt(
    [{ path: "grande.js", content: "x".repeat(50000) }, { path: "outro.js", content: "y" }],
    500
  );
  assert.ok(prompt.length < 500 + 600, String(prompt.length)); // orçamento dos arquivos + instruções
  assert.match(prompt, /--- grande\.js ---/);
  assert.doesNotMatch(prompt, /--- outro\.js ---/);
});

test("parseDeliveryReview entende OK e lista de problemas", () => {
  assert.deepEqual(parseDeliveryReview("OK"), { ok: true, issues: [] });
  assert.deepEqual(parseDeliveryReview("  ok.  "), { ok: true, issues: [] });

  const review = parseDeliveryReview([
    "Achei problemas:",
    "- game.js: função update não existe",
    "2. index.html: canvas sem id",
    "* styles.css não é ligado"
  ].join("\n"));
  assert.equal(review.ok, false);
  assert.deepEqual(review.issues, [
    "game.js: função update não existe",
    "index.html: canvas sem id",
    "styles.css não é ligado"
  ]);
});

test("parseDeliveryReview é robusto com resposta vazia ou sem marcadores", () => {
  assert.equal(parseDeliveryReview("").ok, false);
  const plain = parseDeliveryReview("Está incompleto, falta a lógica do jogo.");
  assert.equal(plain.ok, false);
  assert.match(plain.issues[0], /incompleto/);
});
