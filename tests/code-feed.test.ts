import test from "node:test";
import assert from "node:assert/strict";

import { buildCodeFeed, parseToolText } from "../src/code/codeFeed.ts";
import type { CodeLogEvent } from "../src/code/codeSession.ts";

function event(type: string, text: string, taskId?: string): CodeLogEvent {
  return { at: 1, type, text, taskId };
}

test("parseToolText entende as ações da equipe", () => {
  assert.deepEqual(parseToolText("run ls /workspace"), { tool: "run", label: "Executou", detail: "ls /workspace" });
  assert.equal(parseToolText("write src/a.ts (10 chars)").label, "Escreveu");
  assert.equal(parseToolText("edit src/a.ts").label, "Editou");
  assert.equal(parseToolText("done tudo certo").label, "Concluiu");
  assert.equal(parseToolText("texto solto").label, "Executou");
});

test("buildCodeFeed junta ação + resultado em uma linha de ferramenta", () => {
  const feed = buildCodeFeed([
    event("plan", "Plano: 1. criar"),
    event("action", "run ls"),
    event("result", "run ls → README.md"),
    event("action", "write src/a.ts (20 chars)"),
    event("result", "write src/a.ts → arquivo escrito (20 chars).")
  ]);

  assert.deepEqual(feed.map(item => item.kind), ["message", "tool", "tool"]);
  const first = feed[1];
  assert.equal(first.kind, "tool");
  if (first.kind === "tool") {
    assert.equal(first.label, "Executou");
    assert.equal(first.text, "ls");
    assert.equal(first.detail, "README.md");
  }
});

test("buildCodeFeed começa com o objetivo do usuário e separa erros/revisões", () => {
  const feed = buildCodeFeed([
    event("error", "falhou ao compilar"),
    event("review", "o peão não promove"),
    event("verify", "FALHOU: 1 teste")
  ], "criar xadrez");

  assert.deepEqual(feed[0], { kind: "user", text: "criar xadrez" });
  assert.equal(feed[1].kind, "error");
  assert.equal(feed[2].kind, "review");
  assert.equal(feed[3].kind, "verify");
});

test("buildCodeFeed não repete o objetivo em eventos que não são de ferramenta", () => {
  const feed = buildCodeFeed([
    event("task", "Iniciando t1"),
    event("task", "Iniciando t2")
  ], "objetivo");
  assert.equal(feed.filter(item => item.kind === "user").length, 1);
});
