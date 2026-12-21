import { redactSecrets } from "./secrets.ts";
import { unifiedDiff } from "./diff.ts";
import { normalizePath, assertWritablePath } from "./paths.ts";
import { readGithubArchive } from "./archive.ts";
import {
  AuthorizationRequiredError,
  type GitHubIssue,
  type GitHubUser,
  type GitHubPullRequest,
  type GitHubRepository,
  type PreparedCommit,
  type PreparedCommitFile,
  type WorkspaceFs
} from "./types.ts";

/**
 * GitHubConnector: integração com GitHub.
 *
 * Segurança:
 * - token fornecido pelo usuário, mantido apenas em memória;
 * - nunca gravado em código, logs, memória de projeto ou repositório;
 * - nunca incluído em mensagens de erro (`redactSecrets`);
 * - `clearToken()`;
 * - permissões mínimas (ver `MINIMUM_TOKEN_PERMISSIONS`);
 * - **nada é enviado sem `authorized: true` explícito** em `push()`.
 */

export const GITHUB_API_BASE = "https://api.github.com";
export const GITHUB_API_VERSION = "2022-11-28";

export const MINIMUM_TOKEN_PERMISSIONS = {
  readOnly: {
    "Metadata": "read",
    "Contents": "read"
  },
  push: {
    "Metadata": "read",
    "Contents": "read and write"
  }
} as const;

export interface HttpResponse {
  ok: boolean;
  status: number;
  text: string;
  json(): Promise<unknown>;
}

/** Porta HTTP. No app usa `fetch`; em Android pode usar CapacitorHttp. */
export interface HttpClient {
  request(url: string, init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
  }): Promise<HttpResponse>;
}

export class FetchHttpClient implements HttpClient {
  async request(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<HttpResponse> {
    const response = await fetch(url, { method: init.method, headers: init.headers, body: init.body });
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      text,
      json: async () => { try { return JSON.parse(text); } catch { return null; } }
    };
  }
}

export class GitHubError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(redactSecrets(message));
    this.name = "GitHubError";
    this.status = status;
  }
}

/** Download binário (snapshot do repositório) sem depender do HttpClient de texto. */
export type BinaryFetch = (url: string) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface GitHubConnectorConfig {
  /** Chamado a cada requisição. Token nunca é armazenado pelo connector. */
  tokenProvider: () => string | null;
  http?: HttpClient;
  apiBase?: string;
  /** Download binário; no app usa CapacitorHttp (sem CORS). Padrão: fetch. */
  binaryFetch?: BinaryFetch;
}

export class GitHubConnector {
  private readonly http: HttpClient;
  private readonly apiBase: string;
  private tokenProvider: () => string | null;

  private readonly binaryFetch: BinaryFetch;

  constructor(config: GitHubConnectorConfig) {
    this.tokenProvider = config.tokenProvider;
    this.http = config.http ?? new FetchHttpClient();
    this.apiBase = (config.apiBase ?? GITHUB_API_BASE).replace(/\/+$/, "");
    this.binaryFetch = config.binaryFetch ?? defaultBinaryFetch;
  }

  /** Define/atualiza o token em memória. Nunca é persistido. */
  setTokenProvider(provider: () => string | null): void { this.tokenProvider = provider; }

  /** Remove o token da memória. */
  clearToken(): void { this.tokenProvider = () => null; }

  hasToken(): boolean {
    const token = this.tokenProvider();
    return typeof token === "string" && token.length > 0;
  }

  // ---------------------------------------------------------------- leitura

  async listRepositories(options: { perPage?: number; maxPages?: number; includePrivate?: boolean } = {}): Promise<GitHubRepository[]> {
    this.requireToken();
    const perPage = Math.min(100, Math.max(1, options.perPage ?? 100));
    const maxPages = options.maxPages ?? 5;
    const repos: GitHubRepository[] = [];

    for (let page = 1; page <= maxPages; page++) {
      const data = await this.api<unknown[]>(
        "GET",
        `/user/repos?per_page=${perPage}&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`
      );
      if (!Array.isArray(data) || data.length === 0) break;

      for (const raw of data) {
        const repo = mapRepository(raw);
        if (!repo) continue;
        if (repo.private && options.includePrivate === false) continue;
        repos.push(repo);
      }

      if (data.length < perPage) break;
    }

    return repos;
  }

  /** Confirma o token e devolve o usuário autenticado (útil no onboarding). */
  async getAuthenticatedUser(): Promise<GitHubUser> {
    this.requireToken();
    const raw = await this.api<{ login?: unknown; name?: unknown; avatar_url?: unknown }>("GET", "/user");
    const login = typeof raw?.login === "string" ? raw.login : "";
    if (!login) throw new GitHubError("Resposta de usuário inválida.");
    return {
      login,
      name: typeof raw?.name === "string" ? raw.name : "",
      avatarUrl: typeof raw?.avatar_url === "string" ? raw.avatar_url : ""
    };
  }

  async getRepository(owner: string, repo: string): Promise<GitHubRepository> {
    assertRepoName(owner, repo);
    const raw = await this.api<unknown>("GET", `/repos/${owner}/${repo}`);
    const mapped = mapRepository(raw);
    if (!mapped) throw new GitHubError("Resposta de repositório inválida.");
    return mapped;
  }

  /** Estrutura de arquivos. `ref` = branch/sha. */
  async listTree(owner: string, repo: string, ref?: string): Promise<Array<{ path: string; type: string; sha: string; size: number }>> {
    assertRepoName(owner, repo);
    const branch = ref ?? (await this.getRepository(owner, repo)).defaultBranch;
    const data = await this.api<{ tree?: Array<{ path: string; type: string; sha: string; size?: number }> }>(
      "GET", `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
    );
    return (data.tree ?? []).map(item => ({
      path: item.path, type: item.type, sha: item.sha, size: item.size ?? 0
    }));
  }

  /** Análise de estrutura real do repositório remoto. */
  async analyzeStructure(owner: string, repo: string, ref?: string): Promise<{
    totalFiles: number; totalDirectories: number; topLevel: string[]; extensions: Record<string, number>;
  }> {
    const tree = await this.listTree(owner, repo, ref);
    const files = tree.filter(item => item.type === "blob");
    const dirs = new Set<string>();
    const extensions: Record<string, number> = {};

    for (const file of files) {
      const parts = file.path.split("/");
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
      const name = parts[parts.length - 1];
      const dot = name.lastIndexOf(".");
      const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "(sem extensão)";
      extensions[ext] = (extensions[ext] ?? 0) + 1;
    }

    const topLevel = [...new Set(tree.map(item => item.path.split("/")[0]))].sort();
    return { totalFiles: files.length, totalDirectories: dirs.size, topLevel, extensions };
  }

  /** Leitura de arquivo. Decodifica base64 do GitHub. */
  async readFile(owner: string, repo: string, path: string, ref?: string): Promise<string> {
    assertRepoName(owner, repo);
    const clean = normalizePath(path);
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
    const data = await this.api<{ content?: string; encoding?: string; type?: string }>(
      "GET", `/repos/${owner}/${repo}/contents/${clean.split("/").map(encodeURIComponent).join("/")}${query}`
    );

    if (data.type && data.type !== "file") throw new GitHubError(`Não é um arquivo: ${clean}`);
    if (typeof data.content !== "string") throw new GitHubError(`Arquivo sem conteúdo: ${clean}`);

    if (data.encoding === "base64") return decodeBase64(data.content.replace(/\s/g, ""));
    return data.content;
  }

  /** Lê vários arquivos (com paralelismo limitado). Falhas individuais são reportadas, não silenciadas. */
  async readFiles(owner: string, repo: string, paths: string[], ref?: string): Promise<Array<{ path: string; content: string | null; error?: string }>> {
    const out: Array<{ path: string; content: string | null; error?: string }> = new Array(paths.length);
    await mapLimit(paths, 4, async (path, index) => {
      try {
        out[index] = { path, content: await this.readFile(owner, repo, path, ref) };
      } catch (error) {
        out[index] = { path, content: null, error: error instanceof Error ? redactSecrets(error.message) : "erro" };
      }
    });
    return out;
  }

  async getBranchSha(owner: string, repo: string, branch: string): Promise<string> {
    this.requireToken();
    assertRepoName(owner, repo);
    const data = await this.api<{ object?: { sha?: string } }>(
      "GET", `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`
    );
    const sha = data.object?.sha;
    if (!sha) throw new GitHubError(`Branch não encontrada: ${branch}`);
    return sha;
  }

  // -------------------------------------------------------------- escrita

  /** Cria branch. NÃO envia commits. */
  async createBranch(owner: string, repo: string, baseBranch: string, newBranch: string): Promise<{ branch: string; sha: string }> {
    this.requireToken();
    assertRepoName(owner, repo);
    if (!isValidBranchName(newBranch)) throw new GitHubError(`Nome de branch inválido: ${newBranch}`);

    const sha = await this.getBranchSha(owner, repo, baseBranch);
    await this.api("POST", `/repos/${owner}/${repo}/git/refs`, {
      ref: `refs/heads/${newBranch}`, sha
    });
    return { branch: newBranch, sha };
  }

  /**
   * Prepara um commit SEM enviar. Monta o payload real da Git Data API.
   * `diff` mostra exatamente o que seria enviado.
   */
  async prepareCommit(options: {
    owner: string;
    repo: string;
    branch: string;
    message: string;
    changes: Array<{ path: string; after: string | null; before?: string | null }>;
    author?: { name: string; email: string };
  }): Promise<PreparedCommit> {
    this.requireToken();
    assertRepoName(options.owner, options.repo);

    if (typeof options.message !== "string" || options.message.trim().length === 0) {
      throw new GitHubError("Mensagem de commit obrigatória.");
    }
    if (options.message.length > 4096) throw new GitHubError("Mensagem de commit muito longa.");
    if (options.changes.length === 0) throw new GitHubError("Nenhuma alteração para commitar.");

    const files: PreparedCommitFile[] = [];
    const diffParts: string[] = [];

    for (const change of options.changes) {
      const path = normalizePath(change.path);
      assertWritablePath(path);
      if (containsForbidden(change.after ?? "")) {
        throw new GitHubError(`Alteração em ${path} parece conter segredo. Commit recusado.`);
      }

      files.push({
        path,
        content: change.after === null ? null : change.after,
        mode: "100644"
      });

      diffParts.push(unifiedDiff(change.before ?? "", change.after ?? "", {
        fromFile: `a/${path}`,
        toFile: change.after === null ? "/dev/null" : `b/${path}`
      }).trimEnd());
    }

    const baseSha = await this.getBranchSha(options.owner, options.repo, options.branch);

    return {
      owner: options.owner,
      repo: options.repo,
      branch: options.branch,
      baseSha,
      message: options.message.trim(),
      files,
      diff: diffParts.filter(Boolean).join("\n"),
      author: options.author,
      requiresAuthorization: true,
      createdAt: Date.now()
    };
  }

  /** Visualização de alterações sem enviar. */
  previewDiff(changes: Array<{ path: string; before: string | null; after: string | null }>): string {
    return changes.map(change => unifiedDiff(change.before ?? "", change.after ?? "", {
      fromFile: `a/${change.path}`,
      toFile: change.after === null ? "/dev/null" : `b/${change.path}`
    }).trimEnd()).filter(Boolean).join("\n");
  }

  /**
   * ENVIO AUTORIZADO. Sem `authorized: true` explícito, recusa.
   * Nenhuma chamada de rede é feita antes da verificação.
   */
  async push(prepared: PreparedCommit, options: { authorized: boolean }): Promise<{ sha: string; url: string | null }> {
    if (!options.authorized) throw new AuthorizationRequiredError("enviar commits ao GitHub");
    this.requireToken();
    if (!prepared.requiresAuthorization) throw new AuthorizationRequiredError("enviar commits ao GitHub");
    if (prepared.files.length === 0) throw new GitHubError("Commit sem alterações.");

    const { owner, repo, branch, baseSha } = prepared;

    // 1. blobs
    const tree: Array<{ path: string; mode: string; type: string; sha?: string | null }> = [];
    for (const file of prepared.files) {
      if (file.content === null) {
        tree.push({ path: file.path, mode: file.mode, type: "blob", sha: null });
        continue;
      }
      const blob = await this.api<{ sha?: string }>("POST", `/repos/${owner}/${repo}/git/blobs`, {
        content: file.content, encoding: "utf-8"
      });
      if (!blob.sha) throw new GitHubError(`Falha ao criar blob para ${file.path}.`);
      tree.push({ path: file.path, mode: file.mode, type: "blob", sha: blob.sha });
    }

    // 2. tree
    const treeResult = await this.api<{ sha?: string }>("POST", `/repos/${owner}/${repo}/git/trees`, {
      base_tree: baseSha, tree
    });
    if (!treeResult.sha) throw new GitHubError("Falha ao criar árvore.");

    // 3. commit
    const commit = await this.api<{ sha?: string; html_url?: string }>("POST", `/repos/${owner}/${repo}/git/commits`, {
      message: prepared.message,
      tree: treeResult.sha,
      parents: [baseSha],
      ...(prepared.author ? { author: prepared.author } : {})
    });
    if (!commit.sha) throw new GitHubError("Falha ao criar commit.");

    // 4. atualiza ref (fast-forward, sem force)
    await this.api("PATCH", `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      sha: commit.sha, force: false
    });

    return { sha: commit.sha, url: commit.html_url ?? null };
  }

  // ---------------------------------------------------- pull requests / issues

  /** Abre um Pull Request (branch -> base). Não faz merge. */
  async createPullRequest(options: {
    owner: string;
    repo: string;
    title: string;
    head: string;
    base: string;
    body?: string;
    draft?: boolean;
  }): Promise<GitHubPullRequest> {
    this.requireToken();
    assertRepoName(options.owner, options.repo);
    if (!isValidBranchName(options.head)) throw new GitHubError(`Branch inválida: ${options.head}`);
    if (!isValidBranchName(options.base)) throw new GitHubError(`Branch base inválida: ${options.base}`);
    if (typeof options.title !== "string" || options.title.trim().length === 0) {
      throw new GitHubError("Título do Pull Request obrigatório.");
    }

    const raw = await this.api<unknown>("POST", `/repos/${options.owner}/${options.repo}/pulls`, {
      title: options.title.trim().slice(0, 256),
      head: options.head,
      base: options.base,
      ...(options.body ? { body: options.body.slice(0, 60000) } : {}),
      ...(options.draft ? { draft: true } : {})
    });
    const mapped = mapPullRequest(raw);
    if (!mapped) throw new GitHubError("Resposta de Pull Request inválida.");
    return mapped;
  }

  async listPullRequests(
    owner: string,
    repo: string,
    options: { state?: "open" | "closed" | "all"; perPage?: number } = {}
  ): Promise<GitHubPullRequest[]> {
    assertRepoName(owner, repo);
    const state = options.state ?? "open";
    const perPage = Math.min(100, Math.max(1, options.perPage ?? 20));
    const data = await this.api<unknown[]>("GET", `/repos/${owner}/${repo}/pulls?state=${state}&per_page=${perPage}`);
    if (!Array.isArray(data)) return [];
    return data.map(mapPullRequest).filter((item): item is GitHubPullRequest => item !== null);
  }

  async getPullRequest(owner: string, repo: string, number: number): Promise<GitHubPullRequest> {
    assertRepoName(owner, repo);
    assertNumber(number);
    const raw = await this.api<unknown>("GET", `/repos/${owner}/${repo}/pulls/${number}`);
    const mapped = mapPullRequest(raw);
    if (!mapped) throw new GitHubError("Resposta de Pull Request inválida.");
    return mapped;
  }

  /** Arquivos alterados por um Pull Request (patch por arquivo). */
  async listPullRequestFiles(
    owner: string,
    repo: string,
    number: number,
    maxFiles = 100
  ): Promise<Array<{ path: string; status: string; additions: number; deletions: number; patch: string }>> {
    assertRepoName(owner, repo);
    assertNumber(number);
    const data = await this.api<unknown[]>(
      "GET",
      `/repos/${owner}/${repo}/pulls/${number}/files?per_page=${Math.min(100, Math.max(1, maxFiles))}`
    );
    if (!Array.isArray(data)) return [];
    return data.slice(0, maxFiles).map(raw => {
      const r = (raw ?? {}) as Record<string, unknown>;
      return {
        path: typeof r.filename === "string" ? r.filename : "",
        status: typeof r.status === "string" ? r.status : "modified",
        additions: typeof r.additions === "number" ? r.additions : 0,
        deletions: typeof r.deletions === "number" ? r.deletions : 0,
        patch: typeof r.patch === "string" ? r.patch : ""
      };
    }).filter(item => item.path.length > 0);
  }

  /** Comentário geral em um Pull Request/issue. */
  async commentOnPullRequest(owner: string, repo: string, number: number, body: string): Promise<{ id: number; htmlUrl: string }> {
    this.requireToken();
    assertRepoName(owner, repo);
    assertNumber(number);
    if (typeof body !== "string" || body.trim().length === 0) throw new GitHubError("Comentário vazio.");

    const raw = await this.api<{ id?: number; html_url?: string }>(
      "POST",
      `/repos/${owner}/${repo}/issues/${number}/comments`,
      { body: body.slice(0, 60000) }
    );
    return {
      id: typeof raw?.id === "number" ? raw.id : 0,
      htmlUrl: typeof raw?.html_url === "string" ? raw.html_url : ""
    };
  }

  async listIssues(
    owner: string,
    repo: string,
    options: { state?: "open" | "closed" | "all"; perPage?: number } = {}
  ): Promise<GitHubIssue[]> {
    assertRepoName(owner, repo);
    const state = options.state ?? "open";
    const perPage = Math.min(100, Math.max(1, options.perPage ?? 20));
    const data = await this.api<unknown[]>("GET", `/repos/${owner}/${repo}/issues?state=${state}&per_page=${perPage}`);
    if (!Array.isArray(data)) return [];
    // A API de issues também devolve Pull Requests; aqui só interessam issues.
    return data.map(mapIssue)
      .filter((item): item is GitHubIssue => item !== null && !item.isPullRequest);
  }

  /** Faz o merge de um Pull Request. Ação de escrita: exige token. */
  async mergePullRequest(
    owner: string,
    repo: string,
    number: number,
    options: { method?: "merge" | "squash" | "rebase" } = {}
  ): Promise<{ merged: boolean; sha: string; message: string }> {
    this.requireToken();
    assertRepoName(owner, repo);
    assertNumber(number);
    const raw = await this.api<{ merged?: boolean; sha?: string; message?: string }>(
      "PUT",
      `/repos/${owner}/${repo}/pulls/${number}/merge`,
      { merge_method: options.method ?? "merge" }
    );
    return {
      merged: raw?.merged === true,
      sha: typeof raw?.sha === "string" ? raw.sha : "",
      message: typeof raw?.message === "string" ? raw.message : ""
    };
  }

  /** Fecha um Pull Request sem merge. */
  async closePullRequest(owner: string, repo: string, number: number): Promise<void> {
    this.requireToken();
    assertRepoName(owner, repo);
    assertNumber(number);
    await this.api("PATCH", `/repos/${owner}/${repo}/pulls/${number}`, { state: "closed" });
  }

  /** Comentários de um PR/issue (ordem do GitHub). */
  async listIssueComments(
    owner: string,
    repo: string,
    number: number,
    perPage = 20
  ): Promise<Array<{ id: number; user: string; body: string; htmlUrl: string }>> {
    assertRepoName(owner, repo);
    assertNumber(number);
    const data = await this.api<unknown[]>(
      "GET",
      `/repos/${owner}/${repo}/issues/${number}/comments?per_page=${Math.min(100, Math.max(1, perPage))}`
    );
    if (!Array.isArray(data)) return [];
    return data.map(raw => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const user = r.user as { login?: unknown } | undefined;
      return {
        id: typeof r.id === "number" ? r.id : 0,
        user: typeof user?.login === "string" ? user.login : "",
        body: typeof r.body === "string" ? r.body : "",
        htmlUrl: typeof r.html_url === "string" ? r.html_url : ""
      };
    }).filter(item => item.id > 0);
  }

  /** Cria uma issue (ex.: a partir de uma falha de missão). */
  async createIssue(
    owner: string,
    repo: string,
    options: { title: string; body?: string; labels?: string[] }
  ): Promise<GitHubIssue> {
    this.requireToken();
    assertRepoName(owner, repo);
    if (typeof options.title !== "string" || options.title.trim().length === 0) {
      throw new GitHubError("Título da issue obrigatório.");
    }
    const raw = await this.api<unknown>("POST", `/repos/${owner}/${repo}/issues`, {
      title: options.title.trim().slice(0, 256),
      ...(options.body ? { body: options.body.slice(0, 60000) } : {}),
      ...(options.labels && options.labels.length > 0 ? { labels: options.labels } : {})
    });
    const mapped = mapIssue(raw);
    if (!mapped) throw new GitHubError("Resposta de issue inválida.");
    return mapped;
  }

  // ------------------------------------------------------- workspace local

  /** Importa um repositório remoto para um `WorkspaceFs` (paralelismo limitado). */
  async importInto(fs: WorkspaceFs, owner: string, repo: string, ref?: string, maxFiles = 300): Promise<{ imported: number; skipped: number }> {
    // Repositório público sem token: baixa o snapshot inteiro de uma vez
    // (codeload) para não esbarrar no limite de 60 requisições/hora da API.
    if (!this.hasToken()) {
      const viaArchive = await this.importFromArchive(fs, owner, repo, maxFiles, ref).catch(() => null);
      if (viaArchive) return viaArchive;
    }

    const branch = ref ?? (await this.getRepository(owner, repo)).defaultBranch;
    const tree = await this.listTree(owner, repo, branch);
    const files = tree.filter(item => item.type === "blob").slice(0, maxFiles);
    let imported = 0;
    let skipped = 0;

    await mapLimit(files, 4, async (file) => {
      try {
        // Sem token (repo público), usa o raw.githubusercontent para não
        // esbarrar no limite de 60 requisições/hora da API.
        const content = this.hasToken()
          ? await this.readFile(owner, repo, file.path, branch)
          : await this.readRawFile(owner, repo, branch, file.path);
        await fs.write(file.path, content);
        imported++;
      } catch {
        skipped++;
      }
    });

    return { imported, skipped };
  }

  /** Baixa o repositório público como .tar.gz e escreve no workspace. */
  private async importFromArchive(
    fs: WorkspaceFs,
    owner: string,
    repo: string,
    maxFiles: number,
    ref?: string
  ): Promise<{ imported: number; skipped: number } | null> {
    const archiveRef = (ref ?? "HEAD").split("/").map(encodeURIComponent).join("/");
    const response = await this.binaryFetch(`https://codeload.github.com/${owner}/${repo}/tar.gz/${archiveRef}`);
    if (!response.ok) throw new GitHubError(`Falha ao baixar o repositório (HTTP ${response.status}).`);

    const data = new Uint8Array(await response.arrayBuffer());
    const files = await readGithubArchive(data);
    const paths = Object.keys(files);
    if (paths.length === 0) return null;

    let imported = 0;
    let skipped = 0;
    for (const path of paths) {
      if (imported >= maxFiles) { skipped++; continue; }
      try {
        await fs.write(path, files[path]);
        imported++;
      } catch {
        skipped++;
      }
    }
    return { imported, skipped };
  }

  /** Conteúdo de arquivo público pelo raw.githubusercontent (sem token/limite da API). */
  private async readRawFile(owner: string, repo: string, ref: string, path: string): Promise<string> {
    const clean = normalizePath(path);
    const rawRef = ref.split("/").map(encodeURIComponent).join("/");
    const rawPath = clean.split("/").map(encodeURIComponent).join("/");
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/${rawRef}/${rawPath}`;
    const response = await this.http.request(url, {
      method: "GET",
      headers: { "User-Agent": "NEXORA-AI-DevIntelligence" }
    });
    if (!response.ok) throw new GitHubError(`Falha ao ler ${clean} (HTTP ${response.status}).`);
    return response.text;
  }

  // ------------------------------------------------------------------ API

  private requireToken(): void {
    if (!this.hasToken()) {
      throw new GitHubError(
        "Token GitHub ausente para esta ação. Configure em Configurações → IA " +
        "(ou na aba GitHub do Studio) um token com permissões mínimas " +
        `(${JSON.stringify(MINIMUM_TOKEN_PERMISSIONS.readOnly)} para leitura).`
      );
    }
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = this.tokenProvider();
    const headers: Record<string, string> = {
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "Content-Type": "application/json",
      "User-Agent": "NEXORA-AI-DevIntelligence"
    };
    // Token nunca aparece em logs nem em mensagens de erro.
    if (token) headers["Authorization"] = `Bearer ${token}`;

    let response: HttpResponse;
    try {
      response = await this.http.request(`${this.apiBase}${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (error) {
      throw new GitHubError(redactSecrets(error instanceof Error ? error.message : "Falha de rede."));
    }

    if (!response.ok) {
      const safe = redactSecrets(response.text).slice(0, 500);
      throw new GitHubError(`GitHub respondeu HTTP ${response.status}. ${safe}`, response.status);
    }

    if (response.text === "") return undefined as T;
    try {
      return await response.json() as T;
    } catch {
      throw new GitHubError("Resposta do GitHub não é JSON válido.");
    }
  }
}

// ------------------------------------------------------------------ helpers

/** Executa `task` para cada item com no máximo `limit` chamadas concorrentes. */
async function mapLimit<T>(items: readonly T[], limit: number, task: (item: T, index: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      await task(items[index], index);
    }
  });
  await Promise.all(workers);
}

function assertRepoName(owner: string, repo: string): void {
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new GitHubError(`owner/repo inválido: ${owner}/${repo}`);
  }
}

export function isValidBranchName(name: string): boolean {
  if (name.length === 0 || name.length > 255) return false;
  if (name.startsWith("-") || name.endsWith(".lock") || name.endsWith("/")) return false;
  if (name.includes("..") || name.includes("~") || name.includes("^") || name.includes(":")) return false;
  if (name.includes("?") || name.includes("*") || name.includes("[") || name.includes("\\")) return false;
  if (name.includes("@{") || name.includes(" ")) return false;
  return true;
}

function containsForbidden(content: string): boolean {
  return /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content);
}

function decodeBase64(input: string): string {
  if (typeof atob === "function") {
    const binary = atob(input);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  // Node
  const BufferCtor = (globalThis as { Buffer?: { from(s: string, e: string): { toString(e: string): string } } }).Buffer;
  if (BufferCtor) return BufferCtor.from(input, "base64").toString("utf-8");
  throw new GitHubError("Não foi possível decodificar base64.");
}

interface GitHubRepoRaw {
  id?: number; name?: string; full_name?: string; private?: boolean;
  default_branch?: string; description?: string | null; html_url?: string;
  clone_url?: string; updated_at?: string;
  owner?: { login?: string };
  permissions?: { admin?: boolean; push?: boolean; pull?: boolean };
}

const defaultBinaryFetch: BinaryFetch = async (url) => {
  if (typeof fetch !== "function") throw new Error("Download indisponível neste ambiente.");
  return fetch(url);
};

function assertNumber(value: number): void {
  if (!Number.isInteger(value) || value <= 0) throw new GitHubError("Número inválido.");
}

function mapPullRequest(raw: unknown): GitHubPullRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.number !== "number" || typeof r.title !== "string") return null;
  const head = r.head as { ref?: unknown } | undefined;
  const base = r.base as { ref?: unknown } | undefined;
  const user = r.user as { login?: unknown } | undefined;
  return {
    number: r.number,
    title: r.title,
    state: typeof r.state === "string" ? r.state : "open",
    htmlUrl: typeof r.html_url === "string" ? r.html_url : "",
    head: typeof head?.ref === "string" ? head.ref : "",
    base: typeof base?.ref === "string" ? base.ref : "",
    user: typeof user?.login === "string" ? user.login : "",
    body: typeof r.body === "string" ? r.body : "",
    draft: r.draft === true,
    merged: r.merged === true
  };
}

function mapIssue(raw: unknown): GitHubIssue | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.number !== "number" || typeof r.title !== "string") return null;
  const labels = Array.isArray(r.labels)
    ? r.labels.map(label => typeof label === "string" ? label : (label as { name?: unknown })?.name)
        .filter((name): name is string => typeof name === "string")
    : [];
  const user = r.user as { login?: unknown } | undefined;
  return {
    number: r.number,
    title: r.title,
    state: typeof r.state === "string" ? r.state : "open",
    htmlUrl: typeof r.html_url === "string" ? r.html_url : "",
    body: typeof r.body === "string" ? r.body : "",
    labels,
    user: typeof user?.login === "string" ? user.login : "",
    isPullRequest: typeof r.pull_request === "object" && r.pull_request !== null
  };
}

function mapRepository(raw: unknown): GitHubRepository | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as GitHubRepoRaw;
  if (typeof r.name !== "string" || typeof r.full_name !== "string") return null;

  return {
    id: typeof r.id === "number" ? r.id : 0,
    name: r.name,
    fullName: r.full_name,
    owner: r.owner?.login ?? r.full_name.split("/")[0] ?? "",
    private: r.private === true,
    defaultBranch: r.default_branch ?? "main",
    description: r.description ?? null,
    htmlUrl: r.html_url ?? "",
    cloneUrl: r.clone_url ?? "",
    updatedAt: r.updated_at ?? "",
    permissions: r.permissions
      ? { admin: r.permissions.admin === true, push: r.permissions.push === true, pull: r.permissions.pull === true }
      : undefined
  };
}
