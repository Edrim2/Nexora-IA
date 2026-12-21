import test from "node:test";
import assert from "node:assert/strict";

import {
  clearStudyState,
  datasetJsonl,
  datasetSummary,
  loadStudyState,
  mergeDataset,
  parseDatasetLines,
  splitDataset,
  newStudyState,
  parseStudyCommand,
  saveStudyState,
  summarizeStudy,
  type StudyState
} from "../src/runtime/study.ts";
import { runStudy } from "../src/runtime/studyRunner.ts";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

function state(overrides: Partial<StudyState> = {}): StudyState {
  return {
    ...newStudyState({ repo: "a/b", maxTasks: 2, deadline: Date.now() + 60_000, now: 1000 }),
    ...overrides
  };
}

test("parseStudyCommand entende flags e padrões", () => {
  assert.deepEqual(parseStudyCommand("/estudar Edrim2/Chess-xora"), {
    repoRef: "Edrim2/Chess-xora", maxTasks: 10, minutes: 60, continuePrevious: false,
    branch: undefined, verify: false
  });
  assert.deepEqual(parseStudyCommand("/estudar a/b --tarefas 20 --orcamento 2h --continuar"), {
    repoRef: "a/b", maxTasks: 20, minutes: 120, continuePrevious: true,
    branch: undefined, verify: false
  });
  const withBranch = parseStudyCommand("/estudar a/b --branch feature/x --verificar");
  assert.equal(withBranch?.branch, "feature/x");
  assert.equal(withBranch?.verify, true);
  assert.equal(parseStudyCommand("/estudar a/b --orcamento 90m")?.minutes, 90);
  assert.equal(parseStudyCommand("/estudar a/b --tarefas 999")?.maxTasks, 60);
  assert.equal(parseStudyCommand("olá"), null);
  assert.equal(parseStudyCommand("/estudar"), null);
});

test("dataset JSONL e resumo do estudo", () => {
  const st = state({ records: [
    { at: 1, index: 1, file: "a.ts", task: "t1", ok: true, summary: "feito", steps: 3 },
    { at: 2, index: 2, file: "b.ts", task: "t2", ok: false, summary: "falhou", steps: 1 }
  ] });
  const jsonl = datasetJsonl(st.records);
  assert.equal(jsonl.trim().split("\n").length, 2);
  assert.equal(JSON.parse(jsonl.split("\n")[0]).task, "t1");

  const summary = summarizeStudy(st, st.startedAt + 120_000);
  assert.equal(summary.tasks, 2);
  assert.equal(summary.ok, 1);
  assert.equal(summary.rate, 50);
  assert.equal(summary.minutes, 2);
  assert.match(summary.text, /50% de sucesso/);
});

test("estado do estudo persiste e uma sessão interrompida fica retomável", () => {
  const storage = fakeStorage();
  const running = state({ status: "running", records: [
    { at: 1, index: 1, file: "a.ts", task: "t", ok: true, summary: "ok", steps: 1 }
  ] });

  saveStudyState(running, storage);
  const restored = loadStudyState(storage);
  assert.equal(restored?.status, "stopped");
  assert.equal(restored?.records.length, 1);

  storage.data.set("nexora.study.state.v1", "quebrado");
  assert.equal(loadStudyState(storage), null);

  clearStudyState(storage);
  assert.equal(storage.data.size, 0);
});

test("runStudy executa tarefas e para no limite", async () => {
  const checkpoints: number[] = [];
  const result = await runStudy({
    state: state({ maxTasks: 2, deadline: 10_000 }),
    deps: {
      listFiles: () => ["a.ts", "b.ts"],
      readFile: async path => `conteúdo de ${path}`,
      generateTask: async file => `melhorar ${file}`,
      runTask: async () => ({ ok: true, summary: "feito", steps: 2, verification: "testes ok" }),
      now: () => 1000,
      checkpoint: st => checkpoints.push(st.records.length)
    }
  });

  assert.equal(result.records.length, 2);
  assert.equal(result.status, "done");
  assert.deepEqual(result.records.map(r => r.file), ["a.ts", "b.ts"]);
  assert.ok(checkpoints.length >= 2);
  assert.equal(result.records[0].verification, "testes ok");
});

test("runStudy para depois de 3 falhas seguidas", async () => {
  const result = await runStudy({
    state: state({ maxTasks: 10, deadline: 10_000 }),
    deps: {
      listFiles: () => ["a.ts", "b.ts", "c.ts"],
      readFile: async () => "x",
      generateTask: async file => `tarefa ${file}`,
      runTask: async () => ({ ok: false, summary: "quebrou", steps: 1 }),
      now: () => 1000
    }
  });

  assert.equal(result.records.length, 3);
  assert.equal(result.status, "stopped");
  assert.match(result.error, /3 falhas seguidas/);
});

test("runStudy respeita parada, prazo e erro de leitura", async () => {
  let stop = false;
  const result = await runStudy({
    state: state({ maxTasks: 5, deadline: 10_000 }),
    deps: {
      listFiles: () => ["a.ts"],
      readFile: async () => "x",
      generateTask: async () => "tarefa",
      runTask: async () => { stop = true; return { ok: true, summary: "ok", steps: 1 }; },
      now: () => 1000,
      shouldStop: () => stop
    }
  });
  assert.equal(result.records.length, 1);
  assert.equal(result.status, "stopped");

  const expired = await runStudy({
    state: state({ deadline: 500 }),
    deps: {
      listFiles: () => ["a.ts"], readFile: async () => "x",
      generateTask: async () => "t", runTask: async () => ({ ok: true, summary: "", steps: 0 }),
      now: () => 1000
    }
  });
  assert.equal(expired.records.length, 0);

  const readFail = await runStudy({
    state: state({ maxTasks: 2, deadline: 10_000 }),
    deps: {
      listFiles: () => ["a.ts", "b.ts"],
      readFile: async () => { throw new Error("9p fora"); },
      generateTask: async () => "t",
      runTask: async () => ({ ok: true, summary: "", steps: 0 }),
      now: () => 1000
    }
  });
  assert.equal(readFail.records.length, 0);
  assert.equal(readFail.status, "stopped");
  assert.ok(readFail.studiedFiles.includes("a.ts"));
});

test("runStudy revisita arquivos em rodadas quando o repo é pequeno", async () => {
  let taskNumber = 0;
  const result = await runStudy({
    state: state({ maxTasks: 2, deadline: 10_000, studiedFiles: ["a.ts"] }),
    deps: {
      listFiles: () => ["a.ts"],
      readFile: async () => "x",
      generateTask: async () => `t${++taskNumber}`,
      runTask: async () => ({ ok: true, summary: "", steps: 0 }),
      now: () => 1000
    }
  });
  assert.equal(result.status, "done");
  assert.equal(result.records.length, 2);
});

test("mergeDataset acumula sem duplicar e mantém os recentes", () => {
  const a = { at: 1, index: 1, file: "a.ts", task: "t1", ok: true, summary: "ok", steps: 1 };
  const b = { at: 2, index: 2, file: "b.ts", task: "t2", ok: false, summary: "falhou", steps: 2, evidence: "saída" };
  const first = mergeDataset("", [a, b]);
  assert.equal(first.trim().split("\n").length, 2);

  // Repetir o mesmo registro não duplica; um novo entra.
  const c = { at: 3, index: 3, file: "c.ts", task: "t3", ok: true, summary: "ok", steps: 1 };
  const second = mergeDataset(first, [a, c]);
  const lines = second.trim().split("\n");
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[2]).file, "c.ts");

  // Limite mantém os mais recentes e ignora linha corrompida.
  const limited = mergeDataset("linha inválida\n" + first, [c], 2);
  const parsed = limited.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].file, "c.ts");
});

test("parseDatasetLines e datasetSummary leem o JSONL acumulado", () => {
  const jsonl = [
    JSON.stringify({ file: "a.ts", task: "t1", ok: true, summary: "", steps: 1, at: 1 }),
    "linha quebrada",
    JSON.stringify({ file: "b.ts", task: "t2", ok: false, summary: "", steps: 2, at: 2, verification: "falhou" })
  ].join("\n");

  const records = parseDatasetLines(jsonl);
  assert.equal(records.length, 2);
  assert.equal(records[1].verification, "falhou");
  assert.deepEqual(datasetSummary(jsonl), { total: 2, ok: 1, failed: 1, rate: 50 });
  assert.deepEqual(datasetSummary(""), { total: 0, ok: 0, failed: 0, rate: 0 });
});

test("splitDataset é determinístico e sem sobreposição", () => {
  const jsonl = Array.from({ length: 20 }, (_, i) =>
    JSON.stringify({ file: `f${i}.ts`, task: `t${i}`, ok: true, summary: "", steps: 1, at: i })
  ).join("\n");

  const a = splitDataset(jsonl, { seed: 42 });
  const b = splitDataset(jsonl, { seed: 42 });
  assert.deepEqual(a, b);
  assert.equal(a.train.length + a.val.length + a.test.length, 20);
  const all = [...a.train, ...a.val, ...a.test].map(r => r.file);
  assert.equal(new Set(all).size, 20);
  assert.ok(a.test.length > 0);

  const different = splitDataset(jsonl, { seed: 7 });
  assert.notDeepEqual(a.train.map(r => r.file), different.train.map(r => r.file));

  assert.deepEqual(splitDataset(""), { train: [], val: [], test: [] });
  assert.throws(() => splitDataset(jsonl, { train: 0 }), /Proporções inválidas/);
});
