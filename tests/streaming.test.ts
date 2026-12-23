import test from "node:test";
import assert from "node:assert/strict";

import { parseSseLine } from "../src/ai/streaming.ts";

test("parseSseLine lê deltas no formato OpenAI", () => {
  assert.deepEqual(
    parseSseLine('data: {"model":"gpt-x","choices":[{"delta":{"content":"Olá"}}]}'),
    { text: "Olá", model: "gpt-x" }
  );
  assert.deepEqual(
    parseSseLine('data: {"choices":[{"delta":{"content":" mundo"}}]}'),
    { text: " mundo" }
  );
  assert.deepEqual(parseSseLine('data: {"choices":[{"message":{"content":"final"}}]}'), { text: "final" });
});

test("parseSseLine reconhece o fim e ignora linhas inúteis", () => {
  assert.deepEqual(parseSseLine("data: [DONE]"), { done: true });
  assert.equal(parseSseLine(""), null);
  assert.equal(parseSseLine(": keep-alive"), null);
  assert.equal(parseSseLine("event: message"), null);
  assert.equal(parseSseLine("data: {quebrado}"), null);
  assert.equal(parseSseLine('data: {"choices":[{"delta":{}}]}'), null);
});
