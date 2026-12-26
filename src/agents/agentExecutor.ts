// Execução real das ferramentas dos agentes (código, GitHub e pesquisa).
// Só é chamada depois que o usuário confirma a ação na interface.

import { loadAiSettings } from "../ai/aiSettings.ts";
import { runWebResearch } from "../chat/chatResearch.ts";
import { fetchPageText, type PageFetcher } from "../chat/webReader.ts";
import { GitHubConnector } from "../devintelligence/GitHubConnector.ts";
import { unsupportedCommandReason } from "../runtime/MissionRunner.ts";
import { importRepoToVm } from "../runtime/githubWorkspace.ts";
import { createVmMissionTerminal } from "../runtime/vmMissionTerminal.ts";
import { NoSearchProvider, SearXngProvider, type SearchProvider } from "../research/SearchProvider.ts";
import { AgentWorkspace } from "./agentWorkspace.ts";
import type { AgentKind, AgentToolCall, AgentToolResult } from "./protocol.ts";

export type AgentCommandRunner = (
  command: string,
  files: Record<string, string>,
  workspace: AgentWorkspace
) => Promise<string>;

export interface AgentToolRuntime {
  /** Workspace persistente do agente de código (injetável em testes). */
  workspace?: AgentWorkspace;
  /** Conector do GitHub (padrão: token das Configurações de IA). */
  connector?: GitHubConnector;
  /** Provedor de busca injetado (padrão: SearXNG configurado na aba Pesquisa). */
  searchProvider?: SearchProvider;
  searxngUrl?: string;
  /** Executor de comandos injetado (padrão: terminal Linux embutido). */
  runCommand?: AgentCommandRunner;
  /** Leitor de páginas injetado em testes. */
  pageFetcher?: PageFetcher;
}

const MAX_READ_CHARS = 12_000;
const MAX_TREE_RESULTS = 400;

function ok(summary: string, output: string, sources?: string[]): AgentToolResult {
  return { ok: true, summary, output, ...(sources && sources.length > 0 ? { sources } : {}) };
}

function fail(summary: string, output = ""): AgentToolResult {
  return { ok: false, summary, output };
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (truncado em ${max} caracteres)` : text;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

async function defaultRunCommand(
  command: string,
  files: Record<string, string>,
  workspace: AgentWorkspace
): Promise<string> {
  const settings = loadAiSettings();
  const terminal = createVmMissionTerminal({
    importRepo: async (owner, repoName) => {
      const result = await importRepoToVm(owner, repoName, settings.githubToken);
      return `Repositório ${owner}/${repoName} importado em /workspace (branch ${result.branch}, ${Object.keys(result.files).length} arquivos).`;
    }
  });
  if (terminal.pushFiles) await terminal.pushFiles(files);
  const output = await terminal.run(command, { timeoutMs: 120000 });
  try {
    const pulled = await terminal.readFiles?.();
    if (pulled) workspace.mergeFromVm(pulled);
  } catch {
    // sincronização de volta é melhor esforço; a saída do comando já foi obtida
  }
  return output || "(sem saída)";
}

export async function executeAgentTool(
  kind: AgentKind,
  call: AgentToolCall,
  runtime: AgentToolRuntime = {}
): Promise<AgentToolResult> {
  try {
    if (kind === "code") return await executeCodeTool(call, runtime);
    if (kind === "github") return await executeGitHubTool(call, runtime);
    if (kind === "research") return await executeResearchTool(call, runtime);
    return fail(`Agente desconhecido: ${String(kind)}`);
  } catch (error) {
    return fail(errorMessage(error, "Falha ao executar a ferramenta."));
  }
}

async function executeCodeTool(call: AgentToolCall, runtime: AgentToolRuntime): Promise<AgentToolResult> {
  const workspace = runtime.workspace ?? new AgentWorkspace();
  const args = call.args;

  if (call.tool === "listar_arquivos") {
    const files = workspace.list();
    if (files.length === 0) return ok("Workspace do agente vazio.", "Nenhum arquivo.");
    return ok(
      `${files.length} arquivo(s) no workspace do agente.`,
      files.map(file => `${file.path} (${file.chars} caracteres)`).join("\n")
    );
  }

  if (call.tool === "ler_arquivo") {
    const path = String(args.path ?? "");
    try {
      const content = workspace.read(path);
      return ok(`Arquivo ${path} lido (${content.length} caracteres).`, truncate(content, MAX_READ_CHARS));
    } catch (error) {
      return fail(errorMessage(error, "Não foi possível ler o arquivo."));
    }
  }

  if (call.tool === "escrever_arquivo") {
    const path = String(args.path ?? "");
    const content = typeof args.content === "string" ? args.content : "";
    try {
      const saved = workspace.write(path, content);
      return ok(`Arquivo ${saved} salvo no workspace do agente (${content.length} caracteres).`, `OK: ${saved}`);
    } catch (error) {
      return fail(errorMessage(error, "Não foi possível salvar o arquivo."));
    }
  }

  if (call.tool === "executar_comando") {
    const command = String(args.comando ?? "").trim();
    if (!command) return fail("Comando vazio.");
    const unsupported = unsupportedCommandReason(command);
    if (unsupported) return fail(unsupported);
    const runner = runtime.runCommand ?? defaultRunCommand;
    try {
      const output = await runner(command, workspace.all(), workspace);
      return ok(`Comando executado: ${command.slice(0, 160)}`, output);
    } catch (error) {
      return fail(`Falha no comando: ${errorMessage(error, "erro desconhecido")}`);
    }
  }

  return fail(`Ferramenta desconhecida para o agente de código: ${call.tool}`);
}

async function executeGitHubTool(call: AgentToolCall, runtime: AgentToolRuntime): Promise<AgentToolResult> {
  const connector = runtime.connector ?? new GitHubConnector({
    tokenProvider: () => loadAiSettings().githubToken || null
  });
  const args = call.args;
  const owner = String(args.owner ?? "");
  const repo = String(args.repo ?? "");
  const branch = typeof args.branch === "string" && args.branch.trim() ? args.branch.trim() : undefined;

  if (call.tool === "listar_repositorios") {
    const repos = await connector.listRepositories({ includePrivate: true, perPage: 50 });
    if (repos.length === 0) return ok("Nenhum repositório encontrado.", "(nenhum)");
    return ok(
      `${repos.length} repositório(s) encontrado(s).`,
      repos.map((item, index) =>
        `${index + 1}. ${item.fullName} (${item.private ? "privado" : "público"}) · branch padrão ${item.defaultBranch}` +
        `${item.permissions?.push === false ? " · somente leitura" : ""}`
      ).join("\n")
    );
  }

  if (call.tool === "listar_arquivos") {
    if (!owner || !repo) return fail("Informe owner e repo.");
    const tree = await connector.listTree(owner, repo, branch);
    const files = tree.filter(item => item.type === "blob").map(item => item.path);
    if (files.length === 0) return ok(`Nenhum arquivo em ${owner}/${repo}.`, "(nenhum)");
    const shown = files.slice(0, MAX_TREE_RESULTS);
    const note = files.length > shown.length ? `\n… e mais ${files.length - shown.length} arquivo(s)` : "";
    return ok(
      `${files.length} arquivo(s) em ${owner}/${repo}${branch ? `@${branch}` : ""}.`,
      shown.join("\n") + note
    );
  }

  if (call.tool === "ler_arquivo") {
    const path = String(args.path ?? "");
    if (!owner || !repo || !path) return fail("Informe owner, repo e path.");
    const content = await connector.readFile(owner, repo, path, branch);
    return ok(
      `Arquivo ${owner}/${repo}: ${path} lido (${content.length} caracteres).`,
      truncate(content, MAX_READ_CHARS)
    );
  }

  if (call.tool === "salvar_arquivo") {
    const path = String(args.path ?? "");
    const content = typeof args.content === "string" ? args.content : "";
    const message = String(args.message ?? "").trim();
    const branchName = String(args.branch ?? "").trim();
    if (!owner || !repo || !branchName || !path || !message) {
      return fail("Informe owner, repo, branch, path, content e message.");
    }
    let before: string | null = null;
    try {
      before = await connector.readFile(owner, repo, path, branchName);
    } catch {
      before = null;
    }
    const prepared = await connector.prepareCommit({
      owner,
      repo,
      branch: branchName,
      message,
      changes: [{ path, before, after: content }]
    });
    const result = await connector.push(prepared, { authorized: true });
    return ok(
      `Arquivo salvo em ${owner}/${repo}@${branchName}: ${path} (commit ${result.sha.slice(0, 7)}).`,
      `${result.url ? `url: ${result.url}\n` : ""}sha: ${result.sha}\nbase: ${prepared.baseSha}`
    );
  }

  return fail(`Ferramenta desconhecida para o agente do GitHub: ${call.tool}`);
}

async function executeResearchTool(call: AgentToolCall, runtime: AgentToolRuntime): Promise<AgentToolResult> {
  if (call.tool === "pesquisar_web") {
    const query = String(call.args.consulta ?? "").trim();
    if (!query) return fail("Informe a consulta da pesquisa.");
    const searxngUrl = runtime.searxngUrl;
    let provider = runtime.searchProvider;
    if (!provider) {
      const configured = searxngUrl ?? (() => {
        try { return globalThis.localStorage?.getItem("nexora.searxng.url") ?? ""; } catch { return ""; }
      })();
      provider = configured.trim() ? new SearXngProvider(configured.trim()) : new NoSearchProvider();
    }
    const outcome = await runWebResearch(query, {
      provider,
      searxngUrl: searxngUrl ?? "",
      limit: 6,
      pageLimit: 0
    });
    if (!outcome.ok) return fail(outcome.error ?? "Pesquisa sem resultados.");
    const output = outcome.results
      .map((result, index) => `[${index + 1}] ${result.title}\n${result.url}${result.snippet ? `\n${result.snippet}` : ""}`)
      .join("\n\n");
    return ok(
      `${outcome.results.length} resultado(s) para "${query}".`,
      output,
      outcome.results.map(result => result.url)
    );
  }

  if (call.tool === "ler_pagina") {
    const url = String(call.args.url ?? "").trim();
    if (!/^https?:\/\//i.test(url)) return fail("Use uma URL http:// ou https://.");
    try {
      const page = await fetchPageText(url, runtime.pageFetcher);
      return ok(`Página lida: ${page.url} (${page.text.length} caracteres).`, page.text, [page.url]);
    } catch (error) {
      return fail(`Não foi possível ler a página: ${errorMessage(error, "erro desconhecido")}`);
    }
  }

  return fail(`Ferramenta desconhecida para o agente de pesquisa: ${call.tool}`);
}
