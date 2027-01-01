import test from "node:test";
import assert from "node:assert/strict";

import { detectAutonomousIntent, isFreshWebBuildRequest, looksLikeBuildRequest, slugifyGoal } from "../src/chat/chatIntent.ts";

test("pedidos de criação disparam missão", () => {
  for (const message of [
    "crie um jogo completo de snake em HTML",
    "cria um jogo em HTML estilo CS 2",
    "faça um app de lista de tarefas",
    "monte um site de portfólio",
    "desenvolve um dashboard simples"
  ]) {
    assert.equal(looksLikeBuildRequest(message), true, message);
    assert.equal(detectAutonomousIntent(message, true).autonomous, true, message);
  }
});

test("perguntas e outras tarefas não disparam missão", () => {
  for (const message of [
    "como faço um jogo em HTML?",
    "o que é um jogo 2D?",
    "explique esse código de jogo",
    "qual a diferença entre canvas e svg?",
    "crie um teste para essa função",
    "corrija o bug do chat"
  ]) {
    assert.equal(looksLikeBuildRequest(message), false, message);
    assert.equal(detectAutonomousIntent(message, true).autonomous, false, message);
  }
});

test("isFreshWebBuildRequest separa criação verde de modificação", () => {
  for (const message of [
    "Crie um jogo de xadrez em HTML",
    "crie um jogo da velha completo em html",
    "faça um site de receitas",
    "desenvolva um app de tarefas em HTML"
  ]) {
    assert.equal(isFreshWebBuildRequest(message), true, message);
  }

  for (const message of [
    "crie um jogo de xadrez em HTML e depois adicione timer",
    "melhore o jogo de xadrez que você criou",
    "corrija o bug do game.js",
    "adicione um placar ao meu jogo",
    "crie um clone de https://github.com/edrim2/nexora-ia",
    "como faço um jogo em HTML?"
  ]) {
    assert.equal(isFreshWebBuildRequest(message), false, message);
  }
});

test("/criar força a missão e gera pasta segura", () => {
  const intent = detectAutonomousIntent("/criar um jogo de plataforma", false);
  assert.equal(intent.autonomous, true);
  assert.equal(intent.explicit, true);
  assert.equal(intent.goal, "um jogo de plataforma");

  assert.equal(slugifyGoal("Crie um jogo FPS estilo CS 2!"), "crie-um-jogo-fps-estilo-cs-2");
  assert.equal(slugifyGoal("Ação e Aventura"), "acao-e-aventura");
  assert.equal(slugifyGoal("???"), "projeto");
});
