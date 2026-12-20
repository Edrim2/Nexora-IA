import test from "node:test";
import assert from "node:assert/strict";

import { buildPrReviewPrompt, formatPrReviewComment } from "../src/devintelligence/prReview.ts";

test("buildPrReviewPrompt inclui título, descrição e patches com orçamento", () => {
  const prompt = buildPrReviewPrompt(
    { number: 7, title: "Corrige chat", body: "descrição do PR", head: "nexora/x", base: "main" },
    [
      { path: "src/a.ts", status: "modified", additions: 3, deletions: 1, patch: "+ const a = 2;\n- const a = 1;" },
      { path: "src/b.ts", status: "added", additions: 1, deletions: 0, patch: "+ export const b = 1;" }
    ]
  );
  assert.match(prompt, /Pull Request #7: Corrige chat/);
  assert.match(prompt, /Branch: nexora\/x → main/);
  assert.match(prompt, /Descrição: descrição do PR/);
  assert.match(prompt, /--- src\/a\.ts \(modified, \+3\/-1\) ---/);
  assert.match(prompt, /const a = 2/);
  assert.match(prompt, /Revise:/);
});

test("buildPrReviewPrompt respeita o orçamento de caracteres", () => {
  const files = Array.from({ length: 10 }, (_, i) => ({
    path: `src/f${i}.ts`, status: "modified", additions: 10, deletions: 0,
    patch: "x".repeat(1000)
  }));
  const prompt = buildPrReviewPrompt({ number: 1, title: "t" }, files, 2500);
  assert.ok(prompt.length < 4000, String(prompt.length));
  assert.match(prompt, /src\/f0\.ts/);
  assert.doesNotMatch(prompt, /src\/f9\.ts/);
});

test("buildPrReviewPrompt lida com PR sem patch", () => {
  const prompt = buildPrReviewPrompt({ number: 2, title: "vazio" }, []);
  assert.match(prompt, /Nenhum patch disponível/);
});

test("formatPrReviewComment adiciona cabeçalho", () => {
  assert.equal(formatPrReviewComment("  ok  "), "**Revisão NEXORA**\n\nok");
});
