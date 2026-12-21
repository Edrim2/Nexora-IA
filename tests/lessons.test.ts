import test from "node:test";
import assert from "node:assert/strict";

import {
  addLesson,
  clearLessons,
  errorSignature,
  findLessons,
  formatLessons,
  isLessonFresh,
  LESSONS_KEY,
  lessonsForScope,
  loadLessons,
  MAX_LESSONS,
  saveLessons,
  type Lesson
} from "../src/runtime/lessons.ts";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

test("errorSignature normaliza caminhos, números e aspas", () => {
  const a = errorSignature("npm test", "Error: Cannot find module '/workspace/src/a.ts'");
  const b = errorSignature("npm test", "error: cannot find module 'x'");
  assert.equal(a, b);
  assert.match(a, /^npm test\|/);

  const c = errorSignature("node --check app.js", "SyntaxError: Unexpected token");
  assert.match(c, /^node --check\|syntaxerror/);
});

test("addLesson reforça o mesmo método e cria lição nova para outro", () => {
  let list: Lesson[] = [];
  list = addLesson(list, { scope: "a/b", errorSignature: "npm test|x", method: "npm test --legacy", at: 1 });
  list = addLesson(list, { scope: "a/b", errorSignature: "npm test|x", method: "npm test --legacy", at: 2 });
  list = addLesson(list, { scope: "a/b", errorSignature: "npm test|x", method: "outro comando", at: 3 });

  assert.equal(list.length, 2);
  const first = list.find(item => item.method === "npm test --legacy");
  assert.equal(first?.successes, 2);
  assert.equal(first?.lastUsed, 2);
});

test("addLesson ignora entradas vazias", () => {
  assert.deepEqual(addLesson([], { scope: "x", errorSignature: "", method: "y" }), []);
  assert.deepEqual(addLesson([], { scope: "x", errorSignature: "s", method: "  " }), []);
});

test("lessonsForScope inclui geral e findLessons casa a assinatura", () => {
  const list = [
    ...addLesson([], { scope: "a/b", errorSignature: "sig1", method: "m1" }),
    ...addLesson([], { scope: "geral", errorSignature: "sig2", method: "m2" }),
    ...addLesson([], { scope: "outro/repo", errorSignature: "sig3", method: "m3" })
  ];
  assert.deepEqual(lessonsForScope(list, "a/b").map(l => l.method).sort(), ["m1", "m2"]);
  assert.deepEqual(findLessons(list, "sig2").map(l => l.method), ["m2"]);
  assert.deepEqual(findLessons(list, "sig3", "a/b"), []);
});

test("formatLessons respeita o orçamento", () => {
  assert.equal(formatLessons([]), "");
  const list = Array.from({ length: 10 }, (_, i) => ({
    id: `i${i}`, scope: "x", errorSignature: `sig${i}`, method: "m".repeat(80),
    successes: 1, lastUsed: 0, createdAt: 0, source: ""
  })) as Lesson[];
  const text = formatLessons(list, 200);
  assert.ok(text.length <= 220, String(text.length));
  assert.match(text, /Lições de experiências anteriores/);
});

test("load/save persistem, limitam e sobrevivem a dados inválidos", () => {
  const storage = fakeStorage();
  const list = Array.from({ length: MAX_LESSONS + 20 }, (_, i) => ({
    id: `i${i}`, scope: "x", errorSignature: `sig${i}`, method: `m${i}`,
    successes: i, lastUsed: i, createdAt: 0, source: ""
  })) as Lesson[];

  saveLessons(list, storage);
  const restored = loadLessons(storage);
  assert.equal(restored.length, MAX_LESSONS);
  // ordenado por sucessos: a última (maior) primeiro
  assert.equal(restored[0].successes, MAX_LESSONS + 19);

  storage.data.set(LESSONS_KEY, "não é json");
  assert.deepEqual(loadLessons(storage), []);

  clearLessons(storage);
  assert.equal(storage.data.has(LESSONS_KEY), false);
});

test("lições antigas expiram, a menos que já tenham funcionado várias vezes", () => {
  const now = Date.now();
  const old = { id: "1", scope: "x", errorSignature: "s", method: "m", successes: 1, lastUsed: now - 60 * 86400000, createdAt: 0, source: "" };
  const proven = { ...old, id: "2", successes: 3 };
  const recent = { ...old, id: "3", lastUsed: now };

  assert.equal(isLessonFresh(old, now), false);
  assert.equal(isLessonFresh(proven, now), true);
  assert.equal(isLessonFresh(recent, now), true);
  assert.deepEqual(findLessons([old, proven], "s"), [proven]);
});
