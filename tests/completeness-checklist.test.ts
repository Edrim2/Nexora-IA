import test from "node:test";
import assert from "node:assert/strict";

import {
  detectGenre,
  completenessChecklist,
  formatCompletenessChecklist
} from "../src/devintelligence/completenessChecklist.ts";

test("detecta gênero de jogo de tabuleiro", () => {
  assert.equal(detectGenre("crie um jogo de xadrez completo"), "board");
  assert.equal(detectGenre("faça damas em HTML"), "board");
  assert.equal(detectGenre("jogo da velha para dois jogadores"), "board");
});

test("detecta outros gêneros", () => {
  assert.equal(detectGenre("crie um jogo de plataforma com moedas"), "game");
  assert.equal(detectGenre("faça um app de lista de tarefas"), "app");
  assert.equal(detectGenre("monte um site de portfólio"), "site");
  assert.equal(detectGenre("refatore este módulo de autenticação"), "generic");
});

test("checklist de xadrez cobre regras, turno, xeque-mate e reinício", () => {
  const items = completenessChecklist("jogo de xadrez");
  const all = items.join(" ");
  assert.match(all, /regras completas/i);
  assert.match(all, /turno/i);
  assert.match(all, /xeque-mate/i);
  assert.match(all, /captura/i);
  assert.match(all, /reiniciar|novo jogo/i);
  // Itens de engenharia também entram.
  assert.match(all, /responsiva|celular/i);
  assert.match(all, /referenciados/i);
});

test("checklist de app cobre CRUD e persistência", () => {
  const all = completenessChecklist("app de cadastro de clientes").join(" ");
  assert.match(all, /criar → ver → editar → remover|fluxo principal/i);
  assert.match(all, /localStorage|persistem/i);
});

test("formatCompletenessChecklist é texto numerado para prompt", () => {
  const text = formatCompletenessChecklist("jogo de snake");
  assert.match(text, /Checklist de conclusão/);
  assert.match(text, /1\./);
  assert.match(text, /game over|fim/i);
});
