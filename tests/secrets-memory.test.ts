import test from "node:test";
import assert from "node:assert/strict";

import { scanTextForSecrets, redactSecrets, containsSecret } from "../src/devintelligence/secrets.ts";
import { ProjectMemory, MemoryMemoryStore } from "../src/devintelligence/ProjectMemory.ts";

const GH_TOKEN = "ghp_" + "A".repeat(36);
const OPENAI_KEY = "sk-" + "B".repeat(40);
const PRIVATE_KEY = "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----";

test("nunca devolve segredo em claro", () => {
  const findings = scanTextForSecrets(`token = "${GH_TOKEN}"\nkey: "${OPENAI_KEY}"`, "config.ts");
  assert.ok(findings.length >= 2);
  for (const finding of findings) {
    assert.ok(!finding.excerpt.includes(GH_TOKEN), finding.excerpt);
    assert.ok(!finding.excerpt.includes(OPENAI_KEY), finding.excerpt);
    assert.ok(!JSON.stringify(finding).includes(GH_TOKEN));
    assert.equal(finding.path, "config.ts");
    assert.ok(finding.line >= 1);
  }
});

test("redactSecrets", () => {
  const out = redactSecrets(`Authorization: Bearer ${GH_TOKEN} and ${OPENAI_KEY}`);
  assert.ok(!out.includes(GH_TOKEN));
  assert.ok(!out.includes(OPENAI_KEY));
  assert.ok(out.includes("[REDIGIDO]"));
  assert.ok(redactSecrets(PRIVATE_KEY).includes("[REDIGIDO]"));
});

test("containsSecret", () => {
  assert.equal(containsSecret(`x=${GH_TOKEN}`), true);
  assert.equal(containsSecret("nada aqui"), false);
});

// --------------------------------------------------------- ProjectMemory

test("ProjectMemory funciona e não guarda segredo", async () => {
  const store = new MemoryMemoryStore();
  const memory = new ProjectMemory("proj", store);

  const entry = await memory.remember("fact", "O projeto usa React + Vite.", { tags: ["Stack"] });
  assert.equal(entry.kind, "fact");
  assert.deepEqual(entry.tags, ["stack"]);

  assert.equal((await memory.recall({ kind: "fact" })).length, 1);
  assert.equal((await memory.recall({ query: "vite" })).length, 1);
  assert.equal((await memory.recall({ tag: "stack" })).length, 1);
  assert.equal((await memory.recall({ query: "nada" })).length, 0);

  const context = await memory.context();
  assert.ok(context.includes("React + Vite"));

  // rejeita segredo
  await assert.rejects(() => memory.remember("note", `token ${GH_TOKEN}`), /segredo/i);
  assert.equal(await memory.size(), 1);

  // rejeita dado vazio
  await assert.rejects(() => memory.remember("note", "   "), /vazia/i);

  // nunca persiste campos sensíveis
  const withSecretData = await memory.remember("note", "ok", { data: { token: GH_TOKEN, safe: "x" } });
  assert.ok(!("token" in (withSecretData.data ?? {})));
  assert.equal((withSecretData.data ?? {}).safe, "x");
  assert.ok(!JSON.stringify(withSecretData).includes(GH_TOKEN));

  // isolamento por projeto
  const other = new ProjectMemory("outro", store);
  assert.equal(await other.size(), 0);

  assert.equal(await memory.forget(entry.id), true);
  assert.equal(await memory.forget("nao-existe"), false);

  await memory.remember("note", "a");
  await memory.remember("note", "b");
  await memory.clear();
  assert.equal(await memory.size(), 0);
});
