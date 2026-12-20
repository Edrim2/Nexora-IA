import test from "node:test";
import assert from "node:assert/strict";

import {
  CONTRACT_VERSION,
  DEFAULT_MAX_TOKENS,
  MAX_HISTORY_ENTRIES,
  MAX_MESSAGE_CHARS,
  MAX_PROMPT_CHARS,
  MAX_TOKENS,
  LocalAIContractError,
  buildLocalAIRequest,
  extractModel,
  extractText,
  estimateMaxTokens,
  extractUsage,
  sanitizeHistory,
  toLlamaCppChatBody,
  validateChatMessage
} from "../src/ai/localAiContract.ts";

test("contrato v1.0.0: campos padrão", () => {
  const req = buildLocalAIRequest({ prompt: "  olá  " });
  assert.equal(req.prompt, "olá");
  assert.deepEqual(req.history, []);
  assert.equal(req.maxTokens, DEFAULT_MAX_TOKENS);
  assert.equal(req.temperature, 0.7);
  assert.equal(req.systemPrompt, undefined);
  assert.equal(req.requestId, undefined);
  assert.deepEqual(req.messages, [{ role: "user", content: "olá" }]);
  assert.equal(CONTRACT_VERSION, "1.0.0");
});

test("prompt obrigatório: 'payload' legado não é aceito", () => {
  assert.throws(() => buildLocalAIRequest({ payload: JSON.stringify({ messages: [] }) }), LocalAIContractError);
  assert.throws(() => buildLocalAIRequest({}), /prompt/);
  assert.throws(() => buildLocalAIRequest({ prompt: null }), LocalAIContractError);
  assert.throws(() => buildLocalAIRequest({ prompt: 42 }), /string/);
  assert.throws(() => buildLocalAIRequest({ prompt: "   " }), /vazia/i);
  assert.throws(() => buildLocalAIRequest(null), LocalAIContractError);
  assert.throws(() => buildLocalAIRequest({ prompt: "x".repeat(MAX_PROMPT_CHARS + 1) }), /excede/);
});

test("history validada nos dois lados", () => {
  const req = buildLocalAIRequest({
    prompt: "agora",
    history: [
      { role: "system", content: "você é útil" },
      { role: "user", content: "oi" },
      { role: "assistant", content: "olá" }
    ]
  });
  assert.equal(req.messages.length, 4);
  assert.deepEqual(req.messages[0], { role: "system", content: "você é útil" });
  assert.deepEqual(req.messages[3], { role: "user", content: "agora" });

  assert.throws(() => sanitizeHistory("não é array"), /array/);
  assert.throws(() => sanitizeHistory([{ role: "hacker", content: "x" }]), /role/);
  assert.throws(() => sanitizeHistory([{ role: "user" }]), /content/);
  assert.throws(() => sanitizeHistory([{ role: "user", content: 1 }]), /content/);
  assert.throws(() => sanitizeHistory([{ role: "user", content: "x".repeat(MAX_MESSAGE_CHARS + 1) }]), /excede/);
  assert.throws(
    () => sanitizeHistory(Array.from({ length: MAX_HISTORY_ENTRIES + 1 }, () => ({ role: "user", content: "x" }))),
    /excede/
  );
  assert.throws(() => validateChatMessage(null), /objeto/);
});

test("maxTokens e temperature validados", () => {
  assert.equal(buildLocalAIRequest({ prompt: "x", maxTokens: 1 }).maxTokens, 1);
  assert.equal(buildLocalAIRequest({ prompt: "x", maxTokens: MAX_TOKENS }).maxTokens, MAX_TOKENS);
  assert.throws(() => buildLocalAIRequest({ prompt: "x", maxTokens: 0 }), /maxTokens/);
  assert.throws(() => buildLocalAIRequest({ prompt: "x", maxTokens: MAX_TOKENS + 1 }), /maxTokens/);
  assert.throws(() => buildLocalAIRequest({ prompt: "x", maxTokens: 1.5 }), /inteiro/);
  assert.throws(() => buildLocalAIRequest({ prompt: "x", maxTokens: "10" }), /inteiro/);
  assert.throws(() => buildLocalAIRequest({ prompt: "x", temperature: -1 }), /temperature/);
  assert.throws(() => buildLocalAIRequest({ prompt: "x", temperature: 3 }), /temperature/);
  assert.throws(() => buildLocalAIRequest({ prompt: "x", temperature: NaN }), /temperature/);
  assert.equal(buildLocalAIRequest({ prompt: "x", temperature: 0 }).temperature, 0);
  assert.equal(buildLocalAIRequest({ prompt: "x", temperature: 2 }).temperature, 2);
});

test("systemPrompt vira mensagem system antes do histórico", () => {
  const req = buildLocalAIRequest({
    prompt: "p", history: [{ role: "user", content: "h" }], systemPrompt: "sys"
  });
  assert.deepEqual(req.messages.map(m => m.role), ["system", "user", "user"]);
  assert.equal(req.messages[0].content, "sys");
});

test("corpo OpenAI-compatible para llama.cpp", () => {
  const body = toLlamaCppChatBody(buildLocalAIRequest({ prompt: "oi", maxTokens: 77, temperature: 0.1 }));
  assert.equal(body.max_tokens, 77);
  assert.equal(body.temperature, 0.1);
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(body.messages, [{ role: "user", content: "oi" }]);
});

test("extração de texto/usage/model da resposta do llama.cpp", () => {
  const response = {
    model: "qwen3-1.7b",
    choices: [{ message: { content: "  resposta  " } }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
  };
  assert.equal(extractText(response), "resposta");
  assert.deepEqual(extractUsage(response), { promptTokens: 3, completionTokens: 2, totalTokens: 5 });
  assert.equal(extractModel(response), "qwen3-1.7b");
  assert.equal(extractModel({}), null);
  assert.equal(extractUsage({ usage: { prompt_tokens: 1 } }), null);
  assert.equal(extractUsage({}), null);

  assert.throws(() => extractText({ choices: [] }), /escolha/i);
  assert.throws(() => extractText({ choices: [{ message: { content: "   " } }] }), /vazia/i);
  assert.throws(() => extractText({ choices: [{ message: { content: 1 } }] }), /texto/i);
  assert.throws(() => extractText("x"), /inválida/i);
});

test("Kotlin e TS aplicam as mesmas constantes", async () => {
  const fs = await import("node:fs");
  const kotlin = fs.readFileSync(new URL("../native/android/LocalAIPlugin.kt", import.meta.url), "utf8");
  assert.ok(kotlin.includes("MAX_PROMPT_CHARS = 32000"));
  assert.ok(kotlin.includes("MAX_MESSAGE_CHARS = 32000"));
  assert.ok(kotlin.includes("MAX_HISTORY_ENTRIES = 100"));
  assert.ok(kotlin.includes("MAX_TOKENS = 4096"));
  assert.ok(kotlin.includes("DEFAULT_MAX_TOKENS = 512"));
  assert.ok(kotlin.includes("MAX_TEMPERATURE = 2.0"));
  assert.ok(kotlin.includes('CONTRACT_VERSION = "1.0.0"'));
  // contrato único: não lê mais `payload`
  assert.ok(!/call\.getString\("prompt"\)[\s\S]*payload/.test(kotlin));
  assert.ok(kotlin.includes("O campo legado 'payload' não é mais suportado."));
});

test("estimateMaxTokens cresce com a conversa e respeita os limites", () => {
  const curto = estimateMaxTokens([], "oi");
  assert.ok(curto >= 256, String(curto));

  // Conversa longa: reserva mais espaço para a resposta.
  const longo = estimateMaxTokens(
    Array.from({ length: 10 }, () => ({ content: "x".repeat(4000) })),
    "y".repeat(2000)
  );
  assert.ok(longo > curto);
  assert.equal(longo, MAX_TOKENS);

  // Nunca abaixo do mínimo nem acima do máximo do contrato.
  assert.equal(estimateMaxTokens([], "", { min: 10, reserve: 128 }), 128);
  assert.equal(estimateMaxTokens([{ content: "x".repeat(1_000_000) }], ""), MAX_TOKENS);

  // Múltiplo de 64 para os provedores.
  assert.equal(curto % 64, 0);
});
