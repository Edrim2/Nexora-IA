import test from "node:test";
import assert from "node:assert/strict";

import { unifiedDiff, diffOps, diffStat, splitLines, buildHunks } from "../src/devintelligence/diff.ts";
import { normalizePath, joinPath, isInsideRoot, assertWritablePath, isPathSafe } from "../src/devintelligence/paths.ts";

// ------------------------------------------------------------------- diff

test("unifiedDiff real", () => {
  const before = "a\nb\nc\nd\ne\n";
  const after = "a\nb\nX\nd\ne\n";
  const diff = unifiedDiff(before, after, { fromFile: "a/f", toFile: "b/f" });
  assert.match(diff, /^--- a\/f\n\+\+\+ b\/f\n/);
  assert.match(diff, /@@ -\d+,\d+ \+\d+,\d+ @@/);
  assert.ok(diff.includes("-c"));
  assert.ok(diff.includes("+X"));
  assert.ok(diff.includes(" b"));
  assert.equal(unifiedDiff(before, before), "");
  assert.deepEqual(diffStat(before, after), { added: 1, removed: 1 });
});

test("unifiedDiff criação e remoção", () => {
  const created = unifiedDiff("", "linha1\nlinha2\n");
  assert.ok(created.includes("+linha1"));
  assert.ok(created.includes("+linha2"));
  const removed = unifiedDiff("linha1\n", "");
  assert.ok(removed.includes("-linha1"));
});

test("splitLines trata CRLF e linha final", () => {
  assert.deepEqual(splitLines("a\r\nb\r\n"), ["a", "b"]);
  assert.deepEqual(splitLines("a\nb"), ["a", "b"]);
  assert.deepEqual(splitLines(""), []);
  assert.deepEqual(splitLines("a\n\n"), ["a", ""]);
});

test("buildHunks agrupa alterações próximas", () => {
  const ops = diffOps("1\n2\n3\n4\n5\n6\n7\n8\n9\n", "1\n2\nX\n4\n5\n6\n7\nY\n9\n");
  const hunks = buildHunks(ops, 2);
  assert.ok(hunks.length >= 1);
  assert.equal(hunks[0].ops.filter(o => o.kind !== "context").length >= 2, true);
});

// ------------------------------------------------------------------ paths

test("normalizePath bloqueia saída do workspace", () => {
  assert.equal(normalizePath("a/b/c.ts"), "a/b/c.ts");
  assert.equal(normalizePath("./a//b/"), "a/b");
  assert.equal(normalizePath("a\\b\\c"), "a/b/c");
  assert.equal(normalizePath("/a/b"), "a/b");
  assert.throws(() => normalizePath("../fora"), /fora/);
  assert.throws(() => normalizePath("a/../../fora"), /fora/);
  assert.throws(() => normalizePath("a\0b"), /nulo/);
  assert.equal(isPathSafe("src/a.ts"), true);
  assert.equal(isPathSafe("../x"), false);
  assert.equal(isPathSafe(".git/config"), false);
});

test("joinPath e isInsideRoot", () => {
  assert.equal(joinPath("a", "b", "c"), "a/b/c");
  assert.equal(joinPath("", "x"), "x");
  assert.equal(isInsideRoot("a", "a/b"), true);
  assert.equal(isInsideRoot("a", "a"), true);
  assert.equal(isInsideRoot("a", "ab"), false);
  assert.equal(isInsideRoot("a", "b"), false);
});

test("assertWritablePath bloqueia .git/.env", () => {
  assert.doesNotThrow(() => assertWritablePath("src/a.ts"));
  assert.throws(() => assertWritablePath(".git/config"), /Escrita bloqueada/);
  assert.throws(() => assertWritablePath(".env"), /ambiente/);
  assert.throws(() => assertWritablePath(".env.local"), /ambiente/);
  assert.throws(() => assertWritablePath(""), /vazio/i);
});
