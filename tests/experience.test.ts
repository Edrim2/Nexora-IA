import test from "node:test";
import assert from "node:assert/strict";

import {
  formatExamples,
  formatRecipes,
  promoteRecipe,
  recipeSignature,
  retrieveSimilarExamples
} from "../src/runtime/experience.ts";
import type { StudyRecord } from "../src/runtime/study.ts";

const record = (file: string, task: string, ok: boolean, at: number): StudyRecord => ({
  at, index: at, file, task, ok, summary: ok ? "teste criado e passando" : "erro de sintaxe", steps: 3
});

test("retrieveSimilarExamples prioriza tarefas parecidas e bem-sucedidas", () => {
  const dataset = [
    record("src/ola.ts", "Criar saudação", true, 1),
    record("src/game.js", "Corrigir tiro no jogo FPS", true, 2),
    record("README.md", "Atualizar documentação", true, 3),
    record("src/game.js", "Corrigir tiro no jogo FPS", false, 4)
  ];
  const found = retrieveSimilarExamples("arrumar o tiro do jogo FPS", dataset.map(r => JSON.stringify(r)).join("\n") + "\n", 2);
  assert.ok(found.length > 0);
  assert.equal(found[0].file, "src/game.js");
  assert.equal(found[0].ok, true);
});

test("formatExamples e formatRecipes produzem texto curto e útil", () => {
  const lines = formatExamples([record("src/game.js", "Corrigir tiro", true, 1)]);
  assert.match(lines, /Experiências parecidas/);
  assert.match(lines, /src\/game\.js/);
  assert.equal(formatExamples([]), "");

  const recipes = promoteRecipe([], {
    scope: "geral",
    goal: "criar jogo FPS com tiro e inimigos",
    summary: "jogo criado e testado",
    files: ["index.html", "game.js"],
    verification: "sem erros"
  });
  assert.equal(recipes.length, 1);
  assert.equal(recipes[0].errorSignature, recipeSignature("criar jogo FPS com tiro e inimigos"));
  assert.equal(recipes[0].source, "missao-verificada");
  const text = formatRecipes(recipes);
  assert.match(text, /Receitas que já passaram/);
  assert.match(text, /index\.html, game\.js/);
});

test("promoteRecipe reforça a mesma receita sem duplicar", () => {
  const input = { scope: "geral", goal: "criar jogo FPS", summary: "ok", files: ["index.html"] };
  const first = promoteRecipe([], input);
  const second = promoteRecipe(first, input);
  assert.equal(second.length, 1);
  assert.equal(second[0].successes, 2);
});
