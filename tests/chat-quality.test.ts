import test from "node:test";
import assert from "node:assert/strict";

import { detectAutonomousIntent, extractRepo } from "../src/chat/chatIntent.ts";
import { normalizeAssistantText } from "../src/chat/assistantText.ts";
import { parseMessageBlocks } from "../src/app/messageBlocks.ts";
import { NEXORA_BASE_PROMPT } from "../src/chat/nexoraPersona.ts";

test("chatIntent: pergunta normal não vira missão", () => {
  const cases = [
    "como faço um jogo em react?",
    "explique esse código",
    "o que é um repositório git?",
    "me ajude com esse projeto",
    "qual a diferença entre node e deno?"
  ];
  for (const message of cases) {
    const intent = detectAutonomousIntent(message, true);
    assert.equal(intent.autonomous, false, message);
  }
});

test("chatIntent: comando explícito sempre inicia missão", () => {
  const intent = detectAutonomousIntent("/agente crie um jogo no repo", false);
  assert.equal(intent.autonomous, true);
  assert.equal(intent.explicit, true);
  assert.equal(intent.goal, "crie um jogo no repo");

  assert.equal(detectAutonomousIntent("/missao teste", false).autonomous, true);
  assert.equal(detectAutonomousIntent("/auto rode os testes", false).autonomous, true);
});

test("chatIntent: autonomia + repositório + verbo de ação inicia missão", () => {
  const message = "clone https://github.com/Edrim2/Nexora-IA e corrija os testes";
  assert.equal(detectAutonomousIntent(message, true).autonomous, true);
  // Sem autonomia, não executa sozinho.
  assert.equal(detectAutonomousIntent(message, false).autonomous, false);
  // Com autonomia, mas sem verbo de ação, é só conversa.
  assert.equal(detectAutonomousIntent("o que tem em https://github.com/Edrim2/Nexora-IA", true).autonomous, false);
});

test("chatIntent: extrai owner/repo de URL e de github.com/owner/repo", () => {
  assert.deepEqual(extractRepo("veja https://github.com/Edrim2/Nexora-IA.git"), { owner: "Edrim2", repo: "Nexora-IA" });
  assert.deepEqual(extractRepo("repo github.com/foo/bar/tree/main"), { owner: "foo", repo: "bar" });
  assert.equal(extractRepo("sem repositório aqui"), null);
});

test("assistantText: preserva blocos de código e limpa marcações leves", () => {
  const input = "## Título\n**negrito** e `inline`\n```ts\nconst a = 1;\n```\nfim";
  const out = normalizeAssistantText(input);
  assert.match(out, /```ts\nconst a = 1;\n```/);
  assert.match(out, /Título/);
  assert.doesNotMatch(out, /##/);
  assert.doesNotMatch(out, /\*\*negrito\*\*/);
  assert.match(out, /`inline`/);
});

test("messageBlocks: separa texto e código (inclusive sem fechamento)", () => {
  const blocks = parseMessageBlocks("antes\n```js\nconsole.log(1)\n```\ndepois");
  assert.deepEqual(blocks, [
    { type: "text", text: "antes\n" },
    { type: "code", language: "js", code: "console.log(1)" },
    { type: "text", text: "\ndepois" }
  ]);

  const unclosed = parseMessageBlocks("texto\n```py\nprint(1)");
  assert.equal(unclosed.length, 2);
  assert.deepEqual(unclosed[1], { type: "code", language: "py", code: "print(1)" });

  assert.deepEqual(parseMessageBlocks("só texto"), [{ type: "text", text: "só texto" }]);
});

test("persona proíbe declarar pronto sem evidência", () => {
  assert.match(NEXORA_BASE_PROMPT, /sem evidência de execução ou verificação/);
  assert.match(NEXORA_BASE_PROMPT, /não finja que executou algo/);
});
