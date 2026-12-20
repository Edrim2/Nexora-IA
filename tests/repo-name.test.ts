import test from "node:test";
import assert from "node:assert/strict";

import { cleanRepoName, cleanRepoRef } from "../src/runtime/repoName.ts";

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
