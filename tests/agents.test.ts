import test from "node:test";
import assert from "node:assert/strict";

import {
  AGENT_KINDS,
  AGENT_TOOL_DEFINITIONS,
  buildAgentPrompt,
  buildAgentSystemPrompt,
  describeToolCall,
  parseAgentAction,
  validateAgentToolCall,
  type AgentTranscriptEntry
} from "../src/agents/protocol.ts";
import { idleAgentSnapshot, NexoraAgentSession } from "../src/agents/AgentSession.ts";
import { AgentWorkspace } from "../src/agents/agentWorkspace.ts";
import { executeAgentTool } from "../src/agents/agentExecutor.ts";
import type { GitHubConnector } from "../src/devintelligence/GitHubConnector.ts";
import type { SearchProvider, SearchResult } from "../src/research/SearchProvider.ts";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

test("agentes existem para código, github e pesquisa com ferramentas definidas", () => {
  assert.deepEqual(AGENT_KINDS.map(item => item.id), ["code", "github", "research"]);
  for (const { id } of AGENT_KINDS) {
    assert.ok(AGENT_TOOL_DEFINITIONS[id].length > 0, id);
    assert.match(buildAgentSystemPrompt(id), /JSON válido/);
  }
});

test("parseAgentAction lê JSON puro, com cerca e com texto ao redor", () => {
  assert.deepEqual(parseAgentAction('{"tool":"ler_arquivo","args":{"path":"a.ts"}}'), {
    kind: "tool", tool: "ler_arquivo", args: { path: "a.ts" }
  });
  const fenced = parseAgentAction('```json\n{"final":"Pronto."}\n```');
  assert.deepEqual(fenced, { kind: "final", text: "Pronto." });
  const wrapped = parseAgentAction('Claro: {"final":"Feito"} fim');
  assert.deepEqual(wrapped, { kind: "final", text: "Feito" });
  assert.equal(parseAgentAction("texto qualquer").kind, "invalid");
  assert.equal(parseAgentAction("").kind, "invalid");
});

test("validateAgentToolCall valida ferramenta, obrigatórios, tipos e limites", () => {
  const ok = validateAgentToolCall("code", { tool: "ler_arquivo", args: { path: " src/a.ts " }, thought: "ver" });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.call.args.path, "src/a.ts");

  const missing = validateAgentToolCall("code", { tool: "escrever_arquivo", args: { path: "a.ts" } });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.error, /content/);

  const unknown = validateAgentToolCall("research", { tool: "executar_comando", args: {} });
  assert.equal(unknown.ok, false);

  const nonString = validateAgentToolCall("research", { tool: "pesquisar_web", args: { consulta: 42 } });
  assert.equal(nonString.ok, false);

  const big = validateAgentToolCall("code", { tool: "escrever_arquivo", args: { path: "a", content: "x".repeat(130_000) } });
  assert.equal(big.ok, false);
});

test("describeToolCall mostra o caminho e nunca lança com argumentos estranhos", () => {
  assert.match(describeToolCall("code", { tool: "ler_arquivo", args: { path: "docs/a.md" } }), /docs\/a\.md/);
  assert.match(describeToolCall("github", { tool: "salvar_arquivo", args: { owner: "o", repo: "r", branch: "b", path: "p", message: "m", content: "123" } }), /o\/r@b: p/);
  assert.match(describeToolCall("code", { tool: "nao_existe", args: { x: 1 } }), /nao_existe/);
});

test("buildAgentPrompt resume histórico longo e respeita o limite de passos", () => {
  const entries: AgentTranscriptEntry[] = [
    { id: "1", role: "user", text: "Objetivo" },
    { id: "2", role: "tool_result", text: "ok", ok: true, output: "x".repeat(3000) }
  ];
  const normal = buildAgentPrompt("code", "Objetivo", entries, { steps: 1, maxSteps: 6, forceFinal: false });
  assert.match(normal, /Passos de ferramenta já usados: 1 de 6/);
  assert.match(normal, /uma ferramenta para propor/);
  const forced = buildAgentPrompt("code", "Objetivo", entries, { steps: 6, maxSteps: 6, forceFinal: true });
  assert.match(forced, /Limite de passos atingido/);
});

test("NexoraAgentSession pausa para confirmação e só executa após confirm()", async () => {
  const answers = [
    '{"thought":"listar","tool":"listar_arquivos","args":{}}',
    '{"final":"Workspace vazio."}'
  ];
  const executed: string[] = [];
  const updates: string[] = [];
  const session = new NexoraAgentSession("code", {
    ask: async () => answers.shift() ?? '{"final":"fim"}',
    executeTool: async call => {
      executed.push(call.tool);
      return { ok: true, summary: "0 arquivo(s).", output: "Nenhum arquivo." };
    },
    onUpdate: snapshot => updates.push(snapshot.status)
  });

  await session.start("ver arquivos");
  assert.equal(session.getSnapshot().status, "awaiting_confirmation");
  assert.equal(session.getSnapshot().pending?.tool, "listar_arquivos");
  assert.deepEqual(executed, []);

  await session.confirm();
  assert.deepEqual(executed, ["listar_arquivos"]);
  const done = session.getSnapshot();
  assert.equal(done.status, "done");
  assert.equal(done.finalAnswer, "Workspace vazio.");
  assert.equal(done.steps, 1);
  assert.ok(done.entries.some(entry => entry.role === "tool_call"));
  assert.ok(done.entries.some(entry => entry.role === "tool_result" && entry.ok === true));
  assert.ok(updates.includes("running_tool"));
});

test("NexoraAgentSession recusa ação sem executar e para quando o usuário interrompe", async () => {
  let calls = 0;
  let resolveAsk: ((value: string) => void) | null = null;
  let executed = 0;
  const session = new NexoraAgentSession("research", {
    ask: async () => {
      calls += 1;
      if (calls === 1) return '{"tool":"pesquisar_web","args":{"consulta":"node 24"}}';
      return new Promise<string>(resolve => { resolveAsk = resolve; });
    },
    executeTool: async () => { executed += 1; return { ok: true, summary: "ok" }; }
  });

  await session.start("pesquisar node");
  assert.equal(session.getSnapshot().status, "awaiting_confirmation");
  const rejecting = session.reject();
  assert.equal(session.getSnapshot().status, "thinking");
  assert.equal(executed, 0);
  session.stop();
  resolveAsk?.('{"final":"tarde demais"}');
  await rejecting;
  assert.equal(session.getSnapshot().status, "done");
  assert.equal(session.getSnapshot().finalAnswer, undefined);
  assert.ok(session.getSnapshot().entries.some(entry => entry.text.includes("interrompida")));
});

test("NexoraAgentSession encerra com erro no limite de passos ou falha do modelo", async () => {
  const looping = new NexoraAgentSession("research", {
    ask: async () => '{"tool":"pesquisar_web","args":{"consulta":"x"}}',
    executeTool: async () => ({ ok: true, summary: "ok" }),
    maxSteps: 1
  });
  await looping.start("loop");
  await looping.confirm();
  assert.equal(looping.getSnapshot().status, "error");
  assert.match(looping.getSnapshot().error ?? "", /limite de passos/);

  const failing = new NexoraAgentSession("research", {
    ask: async () => { throw new Error("sem rede"); },
    executeTool: async () => ({ ok: true, summary: "ok" })
  });
  await failing.start("teste");
  assert.equal(failing.getSnapshot().status, "error");
  assert.match(failing.getSnapshot().error ?? "", /sem rede/);
  assert.equal(idleAgentSnapshot("code").status, "idle");
});

test("agente de código cria, lista e lê arquivos no workspace local", async () => {
  const workspace = new AgentWorkspace(memoryStorage());
  const write = await executeAgentTool("code", {
    tool: "escrever_arquivo",
    args: { path: "src/ola.js", content: "console.log('oi');\n" }
  }, { workspace });
  assert.equal(write.ok, true);

  const list = await executeAgentTool("code", { tool: "listar_arquivos", args: {} }, { workspace });
  assert.equal(list.ok, true);
  assert.match(list.output ?? "", /src\/ola\.js/);

  const read = await executeAgentTool("code", { tool: "ler_arquivo", args: { path: "src/ola.js" } }, { workspace });
  assert.equal(read.ok, true);
  assert.match(read.output ?? "", /console\.log\('oi'\)/);

  const blocked = await executeAgentTool("code", { tool: "escrever_arquivo", args: { path: "../fora.txt", content: "x" } }, { workspace });
  assert.equal(blocked.ok, false);

  let ran = "";
  const command = await executeAgentTool("code", { tool: "executar_comando", args: { comando: "node -v" } }, {
    workspace,
    runCommand: async (cmd, files, ws) => {
      ran = cmd;
      assert.ok("src/ola.js" in files);
      ws.write("saida.txt", "ok");
      return "v24";
    }
  });
  assert.equal(command.ok, true);
  assert.equal(ran, "node -v");
  assert.deepEqual(workspace.list().map(file => file.path), ["saida.txt", "src/ola.js"]);

  const heredoc = await executeAgentTool("code", { tool: "executar_comando", args: { comando: "cat <<EOF" } }, { workspace });
  assert.equal(heredoc.ok, false);
});

test("agente de pesquisa usa o provedor configurado e é honesto sem resultados", async () => {
  const results: SearchResult[] = [
    { title: "Node 24", url: "https://nodejs.org/en/blog/release/v24.0.0", snippet: "LTS", source: "teste" }
  ];
  const provider: SearchProvider = {
    id: "searxng",
    label: "Teste",
    available: async () => true,
    search: async () => results
  };
  const found = await executeAgentTool("research", {
    tool: "pesquisar_web",
    args: { consulta: "node 24" }
  }, { searchProvider: provider, searxngUrl: "http://127.0.0.1:8080" });
  assert.equal(found.ok, true);
  assert.deepEqual(found.sources, ["https://nodejs.org/en/blog/release/v24.0.0"]);
  assert.match(found.output ?? "", /Node 24/);

  const page = await executeAgentTool("research", {
    tool: "ler_pagina",
    args: { url: "https://exemplo.com/artigo" }
  }, { pageFetcher: async () => ({ ok: true, status: 200, text: "<p>Texto real</p>" }) });
  assert.equal(page.ok, true);
  assert.match(page.output ?? "", /Texto real/);
  assert.deepEqual(page.sources, ["https://exemplo.com/artigo"]);

  const badUrl = await executeAgentTool("research", { tool: "ler_pagina", args: { url: "file:///etc/passwd" } });
  assert.equal(badUrl.ok, false);

  const offline = await executeAgentTool("research", { tool: "pesquisar_web", args: { consulta: "node" } }, {
    provider: { id: "none", label: "Nenhum", available: async () => false, search: async () => [] } as unknown as SearchProvider,
    searxngUrl: ""
  });
  assert.equal(offline.ok, false);
});

test("agente do GitHub executa leitura e commit real via conector injetado", async () => {
  const pushed: Array<{ files: number; authorized: boolean }> = [];
  const fakeConnector = {
    listRepositories: async () => [
      { fullName: "Edrim2/Nexora-IA", private: true, defaultBranch: "main", permissions: { push: true } }
    ],
    listTree: async () => [
      { path: "README.md", type: "blob", sha: "1", size: 10 },
      { path: "src", type: "tree", sha: "2", size: 0 },
      { path: "src/app.ts", type: "blob", sha: "3", size: 20 }
    ],
    readFile: async (_owner: string, _repo: string, path: string) => `conteúdo de ${path}`,
    prepareCommit: async (options: { owner: string; repo: string; branch: string; message: string; changes: Array<{ path: string; before: string | null; after: string | null }> }) => ({
      owner: options.owner,
      repo: options.repo,
      branch: options.branch,
      baseSha: "abc123",
      message: options.message,
      files: options.changes.map(change => ({ path: change.path, content: change.after, mode: "100644" })),
      diff: "",
      requiresAuthorization: true,
      createdAt: 1
    }),
    push: async (prepared: { files: unknown[] }, options: { authorized: boolean }) => {
      pushed.push({ files: prepared.files.length, authorized: options.authorized });
      return { sha: "deadbeefcafe", url: "https://github.com/Edrim2/Nexora-IA/commit/deadbeefcafe" };
    }
  } as unknown as GitHubConnector;

  const repos = await executeAgentTool("github", { tool: "listar_repositorios", args: {} }, { connector: fakeConnector });
  assert.equal(repos.ok, true);
  assert.match(repos.output ?? "", /Edrim2\/Nexora-IA \(privado\)/);

  const tree = await executeAgentTool("github", { tool: "listar_arquivos", args: { owner: "Edrim2", repo: "Nexora-IA" } }, { connector: fakeConnector });
  assert.equal(tree.ok, true);
  assert.match(tree.output ?? "", /src\/app\.ts/);
  assert.doesNotMatch(tree.output ?? "", /^src$/m);

  const read = await executeAgentTool("github", { tool: "ler_arquivo", args: { owner: "Edrim2", repo: "Nexora-IA", path: "README.md" } }, { connector: fakeConnector });
  assert.equal(read.ok, true);
  assert.match(read.output ?? "", /conteúdo de README\.md/);

  const saved = await executeAgentTool("github", {
    tool: "salvar_arquivo",
    args: {
      owner: "Edrim2", repo: "Nexora-IA", branch: "feature/x",
      path: "docs/exemplos.md", content: "# Exemplos\n", message: "docs: exemplos"
    }
  }, { connector: fakeConnector });
  assert.equal(saved.ok, true);
  assert.match(saved.summary, /commit deadbee/);
  assert.deepEqual(pushed, [{ files: 1, authorized: true }]);

  const incomplete = await executeAgentTool("github", { tool: "salvar_arquivo", args: { owner: "a", repo: "b" } }, { connector: fakeConnector });
  assert.equal(incomplete.ok, false);
});
