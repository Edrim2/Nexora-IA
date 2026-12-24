import test from "node:test";
import assert from "node:assert/strict";

import {
  correctionGoal,
  deterministicIssues,
  runVerifiedMission,
  type VerifiedFile
} from "../src/runtime/verifiedMission.ts";
import type { MissionResult } from "../src/runtime/MissionRunner.ts";

const okResult: MissionResult = {
  ok: true,
  goal: "x",
  steps: [{ step: 1, command: "write index.html", output: "ok" }],
  summary: "arquivos criados"
};

const html: VerifiedFile = { path: "index.html", content: "<html><head></head><body></body></html>", kind: "html" };

test("deterministicIssues detecta asset ausente antes de estática", () => {
  const brokenHtml: VerifiedFile = {
    path: "index.html",
    content: '<html><body><link rel="stylesheet" href="styles.css"><script src="game.js"></script></body></html>',
    kind: "html"
  };
  const issues = deterministicIssues([brokenHtml]);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /styles\.css/);
  assert.match(issues[0], /game\.js/);
});

test("deterministicIssues não acusa assets presentes", () => {
  assert.deepEqual(deterministicIssues([html]), []);
});

test("correctionGoal inclui os problemas reais", () => {
  const goal = correctionGoal("crie um jogo", ["game.js ausente", "função x não definida"]);
  assert.match(goal, /crie um jogo/);
  assert.match(goal, /game\.js ausente/);
  assert.match(goal, /função x não definida/);
});

test("runVerifiedMission corrige problema de revisão até passar", async () => {
  const goals: string[] = [];
  const thoughts: string[] = [];
  let round = 0;

  const result = await runVerifiedMission({
    goal: "crie um jogo",
    runRound: async goal => {
      goals.push(goal);
      round++;
      return { ...okResult, summary: `rodada ${round}` };
    },
    collectFiles: async () => [html],
    verify: async () => ({ ok: true, text: "testes passaram", checks: 1 }),
    review: async () => round === 1 ? "- game.js não foi criado" : "OK",
    onThought: text => thoughts.push(text)
  });

  assert.equal(result.ok, true);
  assert.equal(result.rounds, 2);
  assert.deepEqual(result.issues, []);
  assert.equal(result.verification, "testes passaram");
  assert.equal(goals.length, 2);
  assert.match(goals[1], /game\.js não foi criado/);
  assert.equal(thoughts.length, 1);
});

test("runVerifiedMission nunca aprova bloqueio ou verificação falha", async () => {
  const blocked = await runVerifiedMission({
    goal: "crie um jogo",
    runRound: async () => ({ ...okResult, ok: false, summary: "FINAL: bloqueado - sem tempo" }),
    collectFiles: async () => [html]
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.rounds, 1);
  assert.match(blocked.summary, /bloqueado/);

  const failedCheck = await runVerifiedMission({
    goal: "crie um jogo",
    maxRounds: 2,
    runRound: async () => okResult,
    collectFiles: async () => [html],
    verify: async () => ({ ok: false, text: "npm test falhou" })
  });
  assert.equal(failedCheck.ok, false);
  assert.equal(failedCheck.rounds, 2);
  assert.match(failedCheck.issues[0], /npm test falhou/);
});

test("runVerifiedMission respeita interrupção", async () => {
  const result = await runVerifiedMission({
    goal: "crie um jogo",
    shouldStop: () => true,
    runRound: async () => okResult,
    collectFiles: async () => [html]
  });
  assert.equal(result.ok, false);
  assert.equal(result.rounds, 0);
});
