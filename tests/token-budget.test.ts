import test from "node:test";
import assert from "node:assert/strict";

import { normalizeTokenBudgets, TOKEN_BUDGET_DEFAULTS } from "../src/runtime/tokenBudget.ts";
import { buildMissionContext } from "../src/runtime/missionContext.ts";
import { normalizeAiSettings } from "../src/ai/aiSettings.ts";

test("normalizeTokenBudgets aplica limites e preserva padrões", () => {
  assert.deepEqual(normalizeTokenBudgets({}), TOKEN_BUDGET_DEFAULTS);
  const clamped = normalizeTokenBudgets({
    planMaxTokens: 1,
    codeMaxTokens: 99999,
    contextChars: "12000",
    outputChars: 500
  });
  assert.equal(clamped.planMaxTokens, 150);
  assert.equal(clamped.codeMaxTokens, 16000);
  assert.equal(clamped.contextChars, 12000);
  assert.equal(clamped.outputChars, 3000);
});

test("normalizeAiSettings mantém orçamentos configurados", () => {
  const settings = normalizeAiSettings({ budgets: { codeMaxTokens: 2500 } });
  assert.equal(settings.budgets.codeMaxTokens, 2500);
  assert.equal(settings.budgets.planMaxTokens, TOKEN_BUDGET_DEFAULTS.planMaxTokens);
});

test("buildMissionContext seleciona arquivos relevantes e explica leitura sob demanda", () => {
  const files = {
    "README.md": "projeto exemplo",
    "src/game.js": "function atirar() { return 'tiro'; }",
    "src/styles.css": "body { background: #000; }"
  };
  const context = buildMissionContext({ goal: "corrigir atirar no game.js", files, maxChars: 8000 });
  assert.match(context, /Árvore do repositório/);
  assert.match(context, /src\/game\.js/);
  assert.match(context, /ferramenta read/);
  assert.ok(context.length < 8000);
});
