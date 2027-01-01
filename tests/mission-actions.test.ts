import test from "node:test";
import assert from "node:assert/strict";

import {
  applyEdit,
  extractJsonObjects,
  isSafeRepoPath,
  normalizeActionPath,
  parseMissionActions,
  truncationRecoveryHint
} from "../src/runtime/missionActions.ts";

test("isSafeRepoPath aceita caminho relativo e recusa travessia/absoluto", () => {
  assert.equal(isSafeRepoPath("src/chat/chatService.ts"), true);
  assert.equal(isSafeRepoPath("README.md"), true);
  assert.equal(isSafeRepoPath("../fora.ts"), false);
  assert.equal(isSafeRepoPath("/etc/passwd"), false);
  assert.equal(isSafeRepoPath("src/../fora.ts"), false);
  assert.equal(isSafeRepoPath("C:/windows"), false);
  assert.equal(isSafeRepoPath("src\\\\a.ts"), false);
  assert.equal(isSafeRepoPath(""), false);
});

test("extractJsonObjects pega objetos seguidos e ignora apóstrofos", () => {
  const text = "Aqui: {\"a\":1} e don't esqueça {\"b\":[2,3]} fim";
  assert.deepEqual(extractJsonObjects(text), [{ a: 1 }, { b: [2, 3] }]);
});

test("parseMissionActions valida ferramentas e campos", () => {
  const parsed = parseMissionActions([
    '{"tool":"write","path":"src/a.ts","content":"export const a = 1;"}',
    '{"tool":"run","command":"ls"}'
  ].join("\n"));
  assert.equal(parsed.actions.length, 2);
  assert.deepEqual(parsed.actions[0], { tool: "write", path: "src/a.ts", content: "export const a = 1;" });
  assert.deepEqual(parsed.actions[1], { tool: "run", command: "ls" });
  assert.deepEqual(parsed.errors, []);
});

test("parseMissionActions aceita array e reporta ações inválidas", () => {
  const parsed = parseMissionActions(JSON.stringify([
    { tool: "read", path: "../segredo" },
    { tool: "hackear" },
    { tool: "done", summary: "ok" }
  ]));
  assert.equal(parsed.actions.length, 1);
  assert.equal(parsed.actions[0].tool, "done");
  assert.equal(parsed.errors.length, 2);
  assert.match(parsed.errors[0], /Caminho inválido/);
  assert.match(parsed.errors[1], /Ferramenta desconhecida/);
});

test("parseMissionActions sem JSON devolve erro honesto", () => {
  const parsed = parseMissionActions("vou criar o arquivo agora");
  assert.deepEqual(parsed.actions, []);
  assert.match(parsed.errors[0], /Nenhuma ação JSON/);
});

test("parseMissionActions aceita append com conteúdo", () => {
  const parsed = parseMissionActions(
    JSON.stringify({ tool: "append", path: "game.js", content: "mais código" })
  );
  assert.equal(parsed.errors.length, 0);
  assert.deepEqual(parsed.actions[0], { tool: "append", path: "game.js", content: "mais código" });

  const missing = parseMissionActions(JSON.stringify({ tool: "append", path: "game.js" }));
  assert.equal(missing.actions.length, 0);
  assert.match(missing.errors[0], /content/);
});

test("truncationRecoveryHint sugere write+append para JSON cortado", () => {
  const cut = 'Aqui vai:\n{"tool":"write","path":"game.js","content":"function x() { const board = [';
  const hint = truncationRecoveryHint(cut);
  assert.match(hint, /append/);
  assert.match(hint, /CORTADA/);

  // JSON completo não sugere nada.
  const complete = JSON.stringify({ tool: "write", path: "a.js", content: "x" });
  assert.equal(truncationRecoveryHint(complete), "");
  // Texto sem ação de arquivo não sugere nada.
  assert.equal(truncationRecoveryHint("vou pensar no problema"), "");
});

test("applyEdit exige ocorrência única", () => {
  assert.deepEqual(applyEdit("a = 1;", "1", "2"), { ok: true, content: "a = 2;" });
  assert.match((applyEdit("a = 1;", "9", "2") as { error: string }).error, /não encontrado/);
  assert.match((applyEdit("x x", "x", "y") as { error: string }).error, /mais de uma vez/);
});

test("normalizeActionPath aceita /workspace e mantém outros absolutos inválidos", () => {
  assert.equal(normalizeActionPath("/workspace/src/a.ts"), "src/a.ts");
  assert.equal(normalizeActionPath("/workspace"), "");
  assert.equal(normalizeActionPath("src/a.ts"), "src/a.ts");

  const parsed = parseMissionActions(JSON.stringify([
    { tool: "write", path: "/workspace/jogo/index.html", content: "x" }
  ]));
  assert.equal(parsed.actions.length, 1);
  assert.equal((parsed.actions[0] as { path: string }).path, "jogo/index.html");

  const unsafe = parseMissionActions(JSON.stringify([{ tool: "write", path: "/etc/passwd", content: "x" }]));
  assert.equal(unsafe.actions.length, 0);
});
