import test from "node:test";
import assert from "node:assert/strict";

import {
  parseTeamPlan,
  runTeamMission,
  withQualityTasks,
  type TeamAi,
  type TeamFileWorkspace,
  type TeamMissionEvent,
  type TeamTask
} from "../src/runtime/teamMission.ts";
import type { MissionTerminal } from "../src/runtime/MissionRunner.ts";

function memoryWorkspace(files: Record<string, string> = {}): TeamFileWorkspace & { data: Map<string, string> } {
  const data = new Map(Object.entries(files));
  return {
    data,
    async read(path) {
      if (!data.has(path)) throw new Error(`não existe: ${path}`);
      return data.get(path)!;
    },
    async write(path, content) { data.set(path, content); },
    list() { return [...data.keys()]; }
  };
}

function terminal(): MissionTerminal {
  return {
    async run(command) { return `saída de ${command}`; }
  };
}

function teamAi(options: {
  plan: string;
  worker: string;
  review?: string;
  onPrompt?: (prompt: string, system: string) => void;
}): TeamAi {
  return {
    async generate(prompt, callOptions) {
      const system = callOptions?.systemPrompt ?? "";
      options.onPrompt?.(prompt, system);
      if (system.includes("planejando")) return options.plan;
      if (system.includes("revisora")) return options.review ?? "OK";
      if (system.includes("workspace real")) return options.worker;
      return "OK";
    }
  };
}

const VALID_PLAN = JSON.stringify({
  tasks: [
    { id: "t1", role: "coder", title: "Criar arquivo", files: ["src/a.ts"], dependsOn: [], accept: "arquivo existe" },
    { id: "t2", role: "tester", title: "Verificar", files: [], dependsOn: ["t1"], accept: "testes passam" },
    { id: "t3", role: "reviewer", title: "Revisar", files: [], dependsOn: ["t2"], accept: "sem problemas" }
  ]
});

test("parseTeamPlan valida ids, papéis, dependências e ciclos", () => {
  const plan = parseTeamPlan(VALID_PLAN);
  assert.equal(plan?.length, 3);
  assert.equal(plan?.[1].dependsOn[0], "t1");

  assert.equal(parseTeamPlan("sem json"), null);
  assert.equal(parseTeamPlan(JSON.stringify({ tasks: [] })), null);
  assert.equal(parseTeamPlan(JSON.stringify({ tasks: [{ id: "t1", role: "chefe", title: "x" }] })), null);
  assert.equal(parseTeamPlan(JSON.stringify({ tasks: [
    { id: "t1", role: "coder", title: "a", dependsOn: ["t2"] },
    { id: "t2", role: "coder", title: "b", dependsOn: ["t1"] }
  ] })), null);
  assert.equal(parseTeamPlan(JSON.stringify({ tasks: [
    { id: "t1", role: "coder", title: "a" },
    { id: "t1", role: "coder", title: "b" }
  ] })), null);
});

test("runTeamMission executa plano, verifica e revisa o diff", async () => {
  const files = memoryWorkspace();
  const events: TeamMissionEvent[] = [];
  const prompts: string[] = [];
  let verified = 0;

  const result = await runTeamMission({
    goal: "criar módulo a",
    ai: teamAi({
      plan: VALID_PLAN,
      worker: JSON.stringify([
        { tool: "write", path: "src/a.ts", content: "export const a = 1;" },
        { tool: "done", summary: "arquivo criado" }
      ]),
      onPrompt: prompt => prompts.push(prompt)
    }),
    terminal: terminal(),
    files,
    verify: async () => { verified++; return { ok: true, output: "testes ok" }; },
    onEvent: event => events.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(verified, 1);
  assert.equal(files.data.get("src/a.ts"), "export const a = 1;");
  assert.ok(events.some(e => e.type === "plan"));
  assert.ok(events.some(e => e.type === "verify" && /OK/.test(e.text)));
  assert.ok(events.some(e => e.type === "review"));
  // o revisor recebeu o diff do arquivo criado
  assert.ok(prompts.some(prompt => prompt.includes("Revise o diff") && prompt.includes("export const a = 1;")));
  assert.equal(result.outcomes.filter(o => o.status === "done").length, 3);
});

test("runTeamMission cai em plano automático quando o plano é inválido", async () => {
  const files = memoryWorkspace();
  const result = await runTeamMission({
    goal: "fazer algo",
    ai: teamAi({
      plan: "não é json",
      worker: JSON.stringify([{ tool: "done", summary: "nada a fazer" }])
    }),
    terminal: terminal(),
    files
  });

  assert.equal(result.plan[0].id, "t1");
  assert.equal(result.plan[0].role, "coder");
  assert.equal(result.outcomes[0].status, "done");
});

test("runTeamMission aplica edição estruturada no arquivo", async () => {
  const files = memoryWorkspace({ "a.ts": "const valor = 1;\n" });
  await runTeamMission({
    goal: "mudar valor",
    ai: teamAi({
      plan: JSON.stringify({ tasks: [{ id: "t1", role: "coder", title: "editar", files: ["a.ts"] }] }),
      worker: JSON.stringify([
        { tool: "edit", path: "a.ts", search: "valor = 1", replace: "valor = 2" },
        { tool: "done", summary: "editado" }
      ])
    }),
    terminal: terminal(),
    files
  });
  assert.equal(files.data.get("a.ts"), "const valor = 2;\n");
});

test("runTeamMission re-testa depois de corrigir uma falha", async () => {
  const files = memoryWorkspace();
  let verifyCalls = 0;
  const events: TeamMissionEvent[] = [];

  const result = await runTeamMission({
    goal: "criar e verificar",
    ai: teamAi({
      plan: JSON.stringify({ tasks: [
        { id: "t1", role: "coder", title: "criar", files: ["a.ts"] },
        { id: "t2", role: "tester", title: "testar", dependsOn: ["t1"] }
      ] }),
      worker: JSON.stringify([
        { tool: "write", path: "a.ts", content: "ok" },
        { tool: "done", summary: "feito" }
      ])
    }),
    terminal: terminal(),
    files,
    verify: async () => {
      verifyCalls++;
      return verifyCalls === 1
        ? { ok: false, output: "1 teste falhou" }
        : { ok: true, output: "tudo passou" };
    },
    onEvent: event => events.push(event)
  });

  assert.equal(verifyCalls, 2);
  assert.ok(result.plan.some(task => task.id.startsWith("fix")));
  assert.ok(result.plan.some(task => task.id.startsWith("retest")));
  assert.ok(events.some(e => e.type === "verify" && /FALHOU/.test(e.text)));
  assert.ok(events.some(e => e.type === "verify" && /OK/.test(e.text)));
});

test("runTeamMission marca bloqueio quando o agente não consegue", async () => {
  const files = memoryWorkspace();
  const result = await runTeamMission({
    goal: "tarefa impossível",
    ai: teamAi({
      plan: JSON.stringify({ tasks: [{ id: "t1", role: "coder", title: "fazer" }] }),
      worker: JSON.stringify([{ tool: "blocked", reason: "sem permissão no repo" }])
    }),
    terminal: terminal(),
    files
  });

  assert.equal(result.ok, false);
  assert.equal(result.outcomes[0].status, "blocked");
  assert.match(result.outcomes[0].summary, /sem permissão/);
});

test("runTeamMission delega tarefa ao OpenCode", async () => {
  const delegated: string[] = [];
  const result = await runTeamMission({
    goal: "delegar uma tarefa",
    ai: teamAi({
      plan: JSON.stringify({ tasks: [
        { id: "t1", role: "opencode", title: "implementar recurso grande", accept: "funcionando" }
      ] }),
      worker: ""
    }),
    terminal: terminal(),
    files: memoryWorkspace(),
    delegate: async task => {
      delegated.push(task.title);
      return { ok: true, summary: "feito pelo agente OpenCode" };
    }
  });

  assert.deepEqual(delegated, ["implementar recurso grande"]);
  assert.equal(result.outcomes[0].status, "done");
  assert.match(result.outcomes[0].summary, /OpenCode/);
  assert.equal(result.ok, true);
});

test("runTeamMission sem delegate marca a tarefa opencode como falha", async () => {
  const result = await runTeamMission({
    goal: "delegar sem suporte",
    ai: teamAi({
      plan: JSON.stringify({ tasks: [{ id: "t1", role: "opencode", title: "tarefa" }] }),
      worker: ""
    }),
    terminal: terminal(),
    files: memoryWorkspace()
  });
  assert.equal(result.outcomes[0].status, "failed");
  assert.match(result.outcomes[0].summary, /não está habilitado/);
});

test("withQualityTasks garante teste e revisão sem duplicar", () => {
  const tasks: TeamTask[] = [{ id: "t1", role: "coder", title: "a", files: [], dependsOn: [], accept: "" }];

  const complete = withQualityTasks(tasks, true);
  assert.deepEqual(complete.map(task => task.role), ["coder", "tester", "reviewer"]);
  assert.deepEqual(complete[1].dependsOn, ["t1"]);
  assert.deepEqual(complete[2].dependsOn, [complete[1].id]);

  assert.deepEqual(withQualityTasks(tasks, false).map(task => task.role), ["coder", "reviewer"]);

  const already = withQualityTasks([
    ...tasks,
    { id: "t2", role: "tester", title: "b", files: [], dependsOn: ["t1"], accept: "" },
    { id: "t3", role: "reviewer", title: "c", files: [], dependsOn: ["t2"], accept: "" }
  ], true);
  assert.equal(already.length, 3);
});

test("runTeamMission adiciona revisão automática quando o plano não tem", async () => {
  let reviewerCalls = 0;
  const result = await runTeamMission({
    goal: "plano sem revisor",
    ai: teamAi({
      plan: JSON.stringify({ tasks: [{ id: "t1", role: "coder", title: "criar", files: ["a.ts"] }] }),
      worker: JSON.stringify([
        { tool: "write", path: "a.ts", content: "x" },
        { tool: "done", summary: "ok" }
      ]),
      onPrompt: (_prompt, system) => { if (system.includes("revisora")) reviewerCalls++; }
    }),
    terminal: terminal(),
    files: memoryWorkspace(),
    verify: async () => ({ ok: true, output: "ok" })
  });

  assert.ok(result.plan.some(task => task.role === "reviewer"));
  assert.ok(result.plan.some(task => task.role === "tester"));
  assert.equal(reviewerCalls, 1);
});

test("revisão reprovada vira correção e só aprova depois de nova revisão OK", async () => {
  let reviews = 0;
  let coderCalls = 0;
  const worker = JSON.stringify([
    { tool: "write", path: "src/a.ts", content: "x" },
    { tool: "done", summary: "ok" }
  ]);
  const result = await runTeamMission({
    goal: "criar regra completa",
    ai: {
      async generate(prompt, callOptions) {
        const system = callOptions?.systemPrompt ?? "";
        if (system.includes("planejando")) return VALID_PLAN;
        if (system.includes("workspace real")) { coderCalls++; return worker; }
        if (system.includes("revisora")) {
          reviews++;
          return reviews === 1
            ? "Revisão\n- src/a.ts: falta a regra de xeque-mate"
            : "OK";
        }
        return "OK";
      }
    },
    terminal: terminal(),
    files: memoryWorkspace(),
    verify: async () => ({ ok: true, output: "ok" })
  });

  assert.equal(result.ok, true);
  assert.equal(reviews, 2);
  assert.equal(coderCalls, 2);
  assert.ok(result.plan.some(task => task.id === "fix1"));
  assert.ok(result.plan.some(task => task.id === "re-review1"));
});

test("revisão persistente reprova a missão depois das rodadas de correção", async () => {
  const worker = JSON.stringify([
    { tool: "write", path: "src/a.ts", content: "x" },
    { tool: "done", summary: "ok" }
  ]);
  const result = await runTeamMission({
    goal: "criar jogo completo",
    maxFixRounds: 1,
    ai: {
      async generate(_prompt, callOptions) {
        const system = callOptions?.systemPrompt ?? "";
        if (system.includes("planejando")) return VALID_PLAN;
        if (system.includes("workspace real")) return worker;
        if (system.includes("revisora")) return "Revisão\n- src/a.ts: regra de movimento ausente";
        return "OK";
      }
    },
    terminal: terminal(),
    files: memoryWorkspace(),
    verify: async () => ({ ok: true, output: "ok" })
  });

  assert.equal(result.ok, false);
  assert.equal(result.outcomes.filter(o => o.task.role === "reviewer").length, 2);
  assert.ok(result.outcomes.some(o => o.task.role === "reviewer" && o.status === "failed"));
});
