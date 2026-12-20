import test from "node:test";
import assert from "node:assert/strict";

import { buildMissionReport } from "../src/runtime/missionReport.ts";

test("buildMissionReport monta markdown com plano, passos e verificação", () => {
  const report = buildMissionReport({
    goal: "criar xadrez",
    plan: "1. tabuleiro\n2. regras",
    steps: [
      { command: "mkdir src", output: "" },
      { command: "npm test", output: "1 falhou", error: "exit 1" }
    ],
    summary: "parcial",
    verification: { ok: false, text: "1 teste falhou" },
    repo: "Edrim2/Chess-xora",
    at: 0
  });

  assert.match(report, /^# Missão NEXORA/);
  assert.match(report, /Repositório: Edrim2\/Chess-xora/);
  assert.match(report, /## Plano[\s\S]*1\. tabuleiro/);
  assert.match(report, /## Passos \(2\)/);
  assert.match(report, /`mkdir src`/);
  assert.match(report, /\*\*Erro:\*\* exit 1/);
  assert.match(report, /## Verificação[\s\S]*Resultado: falhou/);
  assert.match(report, /## Resumo[\s\S]*parcial/);
});

test("buildMissionReport trunca saídas enormes e lida com missão vazia", () => {
  const report = buildMissionReport({
    goal: "x",
    steps: [{ command: "cat", output: "y".repeat(5000) }],
    summary: ""
  });
  assert.ok(report.includes("…(truncado)"));
  assert.ok(report.length < 4000);
  assert.match(report, /\(sem resumo\)/);
  assert.match(report, /\(sem plano registrado\)/);

  const empty = buildMissionReport({ goal: "x", steps: [], summary: "nada" });
  assert.match(empty, /\(nenhum passo executado\)/);
});
