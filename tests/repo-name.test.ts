import test from "node:test";
import assert from "node:assert/strict";

import { cleanRepoName, cleanRepoRef, parseRepoRef } from "../src/runtime/repoName.ts";

test("cleanRepoName remove marcas invisíveis de textos colados", () => {
  assert.equal(cleanRepoName("Nexora-IA\u2069"), "Nexora-IA");
  assert.equal(cleanRepoName("\u202EOdrim2\u200B"), "Odrim2");
  assert.equal(cleanRepoName("  Chess-xora  "), "Chess-xora");
  assert.equal(cleanRepoName(""), "");
});

test("cleanRepoRef limpa owner e repo sem mutar o original", () => {
  const original = { owner: "Edrim2\u2069", repo: "Chess-xora\u200B" };
  const cleaned = cleanRepoRef(original);
  assert.deepEqual(cleaned, { owner: "Edrim2", repo: "Chess-xora" });
  assert.equal(original.owner, "Edrim2\u2069");
});

test("parseRepoRef aceita owner/repo, github.com e URL", () => {
  assert.deepEqual(parseRepoRef("Edrim2/Chess-xora"), { owner: "Edrim2", repo: "Chess-xora" });
  assert.deepEqual(parseRepoRef("github.com/Edrim2/Nexora-IA.git"), { owner: "Edrim2", repo: "Nexora-IA" });
  assert.deepEqual(parseRepoRef("https://github.com/Edrim2/Nexora-IA/tree/main"), { owner: "Edrim2", repo: "Nexora-IA" });
  assert.deepEqual(parseRepoRef("Edrim2/Chess-xora\u2069"), { owner: "Edrim2", repo: "Chess-xora" });
  assert.equal(parseRepoRef("sem repo"), null);
  assert.equal(parseRepoRef(""), null);
});
