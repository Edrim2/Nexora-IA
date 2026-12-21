import test from "node:test";
import assert from "node:assert/strict";

import { GitHubConnector, GitHubError, isValidBranchName, type HttpClient, type HttpResponse } from "../src/devintelligence/GitHubConnector.ts";
import { AuthorizationRequiredError } from "../src/devintelligence/types.ts";

const FAKE_TOKEN = "ghp_" + "T".repeat(36);

class FakeHttp implements HttpClient {
  calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
  private readonly responder: (url: string, method: string, body?: string) => { status?: number; json?: unknown; text?: string };
  constructor(responder: (url: string, method: string, body?: string) => { status?: number; json?: unknown; text?: string }) {
    this.responder = responder;
  }

  async request(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<HttpResponse> {
    this.calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const r = this.responder(url, init.method, init.body);
    const text = r.text ?? JSON.stringify(r.json ?? {});
    return {
      ok: (r.status ?? 200) >= 200 && (r.status ?? 200) < 300,
      status: r.status ?? 200,
      text,
      json: async () => { try { return JSON.parse(text); } catch { return null; } }
    };
  }
}

function connector(http: HttpClient, token: string | null = FAKE_TOKEN): GitHubConnector {
  return new GitHubConnector({ tokenProvider: () => token, http });
}

test("listRepositories real via GitHub API", async () => {
  const http = new FakeHttp((url) => {
    assert.ok(url.includes("/user/repos"), url);
    return { json: [{
      id: 1, name: "Nexora-IA", full_name: "Edrim2/Nexora-IA", private: false,
      default_branch: "main", description: "d", html_url: "https://github.com/Edrim2/Nexora-IA",
      clone_url: "https://github.com/Edrim2/Nexora-IA.git", updated_at: "2026-01-01T00:00:00Z",
      owner: { login: "Edrim2" }, permissions: { admin: true, push: true, pull: true }
    }] };
  });

  const repos = await connector(http).listRepositories();
  assert.equal(repos.length, 1);
  assert.equal(repos[0].fullName, "Edrim2/Nexora-IA");
  assert.equal(repos[0].defaultBranch, "main");
  assert.equal(repos[0].permissions?.push, true);
  assert.equal(repos[0].owner, "Edrim2");

  // Authorization: Bearer token, nunca no corpo/url
  assert.equal(http.calls[0].headers.Authorization, `Bearer ${FAKE_TOKEN}`);
  assert.ok(!http.calls[0].url.includes(FAKE_TOKEN));
  assert.ok(!JSON.stringify(http.calls[0].body ?? "").includes(FAKE_TOKEN));
  assert.equal(http.calls[0].headers["X-GitHub-Api-Version"], "2022-11-28");
});

test("token ausente -> erro claro, nenhuma requisição", async () => {
  const http = new FakeHttp(() => ({ json: [] }));
  await assert.rejects(() => connector(http, null).listRepositories(), /Token GitHub ausente/);
  assert.equal(http.calls.length, 0);

  const c = connector(http);
  assert.equal(c.hasToken(), true);
  c.clearToken();
  assert.equal(c.hasToken(), false);
  await assert.rejects(() => c.listRepositories(), /Token GitHub ausente/);
});

test("erro HTTP não vaza token", async () => {
  const http = new FakeHttp(() => ({ status: 401, text: `Bad credentials ${FAKE_TOKEN}` }));
  await assert.rejects(
    () => connector(http).listRepositories(),
    (error: unknown) => {
      assert.ok(error instanceof GitHubError);
      assert.ok(!error.message.includes(FAKE_TOKEN), error.message);
      assert.equal(error.status, 401);
      return true;
    }
  );
});

test("readFile decodifica base64", async () => {
  const content = "export const x = 1;\n";
  const base64 = Buffer.from(content, "utf-8").toString("base64");
  const http = new FakeHttp(() => ({ json: { type: "file", encoding: "base64", content: base64 } }));

  const read = await connector(http).readFile("Edrim2", "Nexora-IA", "src/x.ts", "main");
  assert.equal(read, content);
  assert.ok(http.calls[0].url.includes("/repos/Edrim2/Nexora-IA/contents/src/x.ts?ref=main"));
});

test("listTree e analyzeStructure", async () => {
  const http = new FakeHttp((url) => {
    if (url.includes("/git/refs/heads/main")) return { json: { object: { sha: "abc123" } } };
    return { json: { tree: [
      { path: "src", type: "tree", sha: "t1" },
      { path: "src/a.ts", type: "blob", sha: "b1", size: 10 },
      { path: "src/b.ts", type: "blob", sha: "b2", size: 20 },
      { path: "README.md", type: "blob", sha: "b3", size: 5 }
    ] } };
  });

  const c = connector(http);
  const tree = await c.listTree("o", "r", "main");
  assert.equal(tree.length, 4);

  const structure = await c.analyzeStructure("o", "r", "main");
  assert.equal(structure.totalFiles, 3);
  assert.equal(structure.totalDirectories, 1);
  assert.deepEqual(structure.topLevel, ["README.md", "src"]);
  assert.equal(structure.extensions["ts"], 2);
});

test("createBranch", async () => {
  const http = new FakeHttp((url, method) => {
    if (url.includes("/git/refs/heads/main")) return { json: { object: { sha: "sha-base" } } };
    if (method === "POST" && url.endsWith("/git/refs")) return { json: { ref: "refs/heads/feature/x" } };
    return { json: {} };
  });

  const result = await connector(http).createBranch("o", "r", "main", "feature/x");
  assert.equal(result.branch, "feature/x");
  assert.equal(result.sha, "sha-base");
  const post = http.calls.find(c => c.method === "POST")!;
  assert.ok(JSON.parse(post.body!).ref === "refs/heads/feature/x");
  assert.ok(JSON.parse(post.body!).sha === "sha-base");
});

test("nome de branch", () => {
  assert.equal(isValidBranchName("feature/x"), true);
  assert.equal(isValidBranchName("main"), true);
  assert.equal(isValidBranchName("a..b"), false);
  assert.equal(isValidBranchName("a b"), false);
  assert.equal(isValidBranchName("-x"), false);
  assert.equal(isValidBranchName("x.lock"), false);
  assert.equal(isValidBranchName("a~b"), false);
  assert.equal(isValidBranchName("a^b"), false);
  assert.equal(isValidBranchName(""), false);
});

test("prepareCommit NÃO envia nada e mostra diff", async () => {
  const http = new FakeHttp((url) => {
    if (url.includes("/git/refs/heads/main")) return { json: { object: { sha: "base-sha" } } };
    return { json: {} };
  });

  const prepared = await connector(http).prepareCommit({
    owner: "o", repo: "r", branch: "main",
    message: "feat: ajuste",
    changes: [
      { path: "src/a.ts", before: "a", after: "b" },
      { path: "src/old.ts", before: "x", after: null }
    ]
  });

  assert.equal(prepared.baseSha, "base-sha");
  assert.equal(prepared.requiresAuthorization, true);
  assert.equal(prepared.files.length, 2);
  assert.equal(prepared.files[1].content, null);
  assert.ok(prepared.diff.includes("-a"));
  assert.ok(prepared.diff.includes("+b"));
  assert.ok(prepared.diff.includes("/dev/null"));
  // nenhuma chamada de escrita
  assert.equal(http.calls.filter(c => c.method !== "GET").length, 0);
});

test("prepareCommit recusa segredo e caminho proibido", async () => {
  const http = new FakeHttp(() => ({ json: { object: { sha: "s" } } }));
  const c = connector(http);

  await assert.rejects(() => c.prepareCommit({
    owner: "o", repo: "r", branch: "main", message: "x",
    changes: [{ path: "a.ts", after: `-----BEGIN RSA PRIVATE KEY-----\nz\n-----END RSA PRIVATE KEY-----` }]
  }), /segredo/i);

  await assert.rejects(() => c.prepareCommit({
    owner: "o", repo: "r", branch: "main", message: "x",
    changes: [{ path: ".env", after: "A=1" }]
  }), /ambiente|Escrita bloqueada/i);

  await assert.rejects(() => c.prepareCommit({
    owner: "o", repo: "r", branch: "main", message: "   ", changes: [{ path: "a", after: "b" }]
  }), /Mensagem/);

  await assert.rejects(() => c.prepareCommit({
    owner: "o", repo: "r", branch: "main", message: "x", changes: []
  }), /Nenhuma alteração/);
});

test("push SEM autorização explícita recusa e não faz rede", async () => {
  const http = new FakeHttp((url) =>
    url.includes("/git/refs/heads/main") ? { json: { object: { sha: "base-sha" } } } : { json: { sha: "new" } }
  );
  const c = connector(http);

  const prepared = await c.prepareCommit({
    owner: "o", repo: "r", branch: "main", message: "x",
    changes: [{ path: "a.ts", after: "b" }]
  });
  http.calls.length = 0;

  await assert.rejects(() => c.push(prepared, { authorized: false }), AuthorizationRequiredError);
  assert.equal(http.calls.length, 0, "nenhuma requisição sem autorização");

  // @ts-expect-error testando runtime
  await assert.rejects(() => c.push({ ...prepared, requiresAuthorization: false }, { authorized: true }), AuthorizationRequiredError);
  assert.equal(http.calls.length, 0);
});

test("push autorizado usa Git Data API sem force", async () => {
  const http = new FakeHttp((url, method) => {
    if (url.includes("/git/refs/heads/main") && method === "GET") return { json: { object: { sha: "base-sha" } } };
    if (url.endsWith("/git/blobs")) return { json: { sha: "blob-sha" } };
    if (url.endsWith("/git/trees")) return { json: { sha: "tree-sha" } };
    if (url.endsWith("/git/commits")) return { json: { sha: "commit-sha", html_url: "https://x" } };
    if (url.includes("/git/refs/heads/main") && method === "PATCH") return { json: { ok: true } };
    return { json: {} };
  });

  const c = connector(http);
  const prepared = await c.prepareCommit({
    owner: "o", repo: "r", branch: "main", message: "feat",
    changes: [{ path: "a.ts", after: "b" }]
  });
  http.calls.length = 0;

  const result = await c.push(prepared, { authorized: true });
  assert.equal(result.sha, "commit-sha");

  const methods = http.calls.map(c => `${c.method} ${new URL(c.url).pathname}`);
  assert.ok(methods.some(m => m.startsWith("POST /repos/o/r/git/blobs")));
  assert.ok(methods.some(m => m.startsWith("POST /repos/o/r/git/trees")));
  assert.ok(methods.some(m => m.startsWith("POST /repos/o/r/git/commits")));
  assert.ok(methods.some(m => m.startsWith("PATCH /repos/o/r/git/refs/heads/main")));

  const patch = http.calls.find(c => c.method === "PATCH")!;
  assert.equal(JSON.parse(patch.body!).force, false);
  assert.equal(JSON.parse(patch.body!).sha, "commit-sha");

  const commitBody = JSON.parse(http.calls.find(c => c.url.endsWith("/git/commits"))!.body!);
  assert.deepEqual(commitBody.parents, ["base-sha"]);
  assert.ok(!JSON.stringify(http.calls).includes(FAKE_TOKEN.split("_")[1] + FAKE_TOKEN.split("_")[1]));
});

test("previewDiff não envia nada", () => {
  const c = connector(new FakeHttp(() => ({ json: {} })), null);
  const diff = c.previewDiff([{ path: "a", before: "x", after: "y" }]);
  assert.ok(diff.includes("-x"));
  assert.ok(diff.includes("+y"));
});

// ------------------------------------------------------- pull requests / issues

test("createPullRequest valida e envia branch/base", async () => {
  const http = new FakeHttp((url, method, body) => {
    assert.equal(method, "POST");
    assert.ok(url.endsWith("/repos/Edrim2/Nexora-IA/pulls"), url);
    const payload = JSON.parse(String(body)) as { title: string; head: string; base: string; body?: string };
    assert.equal(payload.title, "NEXORA: corrige chat");
    assert.equal(payload.head, "nexora/missao-1");
    assert.equal(payload.base, "main");
    assert.match(payload.body ?? "", /testes/);
    return { json: {
      number: 7, title: "NEXORA: corrige chat", state: "open",
      html_url: "https://github.com/Edrim2/Nexora-IA/pull/7",
      head: { ref: "nexora/missao-1" }, base: { ref: "main" },
      user: { login: "Edrim2" }, body: "testes", draft: false, merged: false
    } };
  });

  const pr = await connector(http).createPullRequest({
    owner: "Edrim2", repo: "Nexora-IA",
    title: "NEXORA: corrige chat",
    head: "nexora/missao-1", base: "main", body: "testes"
  });
  assert.equal(pr.number, 7);
  assert.equal(pr.htmlUrl, "https://github.com/Edrim2/Nexora-IA/pull/7");
  assert.equal(pr.head, "nexora/missao-1");

  await assert.rejects(() => connector(http).createPullRequest({
    owner: "Edrim2", repo: "Nexora-IA", title: " ", head: "x", base: "main"
  }), /Título/);
  await assert.rejects(() => connector(http).createPullRequest({
    owner: "Edrim2", repo: "Nexora-IA", title: "ok", head: "branch inválida", base: "main"
  }), /Branch inválida/);
});

test("listPullRequests, arquivos e comentário usam as rotas certas", async () => {
  const http = new FakeHttp((url, method, body) => {
    if (url.includes("/pulls?state=open") && method === "GET") {
      return { json: [{ number: 3, title: "PR 3", state: "open", head: { ref: "a" }, base: { ref: "main" } }] };
    }
    if (url.includes("/pulls/3/files") && method === "GET") {
      return { json: [{ filename: "src/a.ts", status: "modified", additions: 2, deletions: 1, patch: "@@" }] };
    }
    if (url.endsWith("/issues/3/comments") && method === "POST") {
      assert.match(String(body), /revisão/);
      return { json: { id: 99, html_url: "https://github.com/x/comment/99" } };
    }
    throw new Error(`rota inesperada: ${method} ${url}`);
  });

  const prs = await connector(http).listPullRequests("Edrim2", "Nexora-IA");
  assert.equal(prs.length, 1);
  assert.equal(prs[0].number, 3);

  const files = await connector(http).listPullRequestFiles("Edrim2", "Nexora-IA", 3);
  assert.equal(files[0].path, "src/a.ts");
  assert.equal(files[0].additions, 2);

  const comment = await connector(http).commentOnPullRequest("Edrim2", "Nexora-IA", 3, "revisão ok");
  assert.equal(comment.id, 99);
});

test("listIssues ignora Pull Requests e preserva labels", async () => {
  const http = new FakeHttp((url) => {
    assert.ok(url.includes("/issues?state=open"), url);
    return { json: [
      { number: 10, title: "Bug no chat", state: "open", body: "descrição", labels: [{ name: "bug" }], user: { login: "Edrim2" } },
      { number: 11, title: "PR disfarçado", state: "open", pull_request: { url: "x" } }
    ] };
  });

  const issues = await connector(http).listIssues("Edrim2", "Nexora-IA");
  assert.equal(issues.length, 1);
  assert.equal(issues[0].number, 10);
  assert.deepEqual(issues[0].labels, ["bug"]);
});

test("leitura de repositório público funciona sem token", async () => {
  const http = new FakeHttp(url => {
    if (url.endsWith("/repos/Edrim2/Nexora-IA")) {
      return { json: {
        id: 1, name: "Nexora-IA", full_name: "Edrim2/Nexora-IA", private: false,
        default_branch: "main", owner: { login: "Edrim2" }
      } };
    }
    if (url.includes("/git/trees/")) return { json: { tree: [] } };
    if (url.includes("/contents/")) return { json: { content: "b2xh", encoding: "base64", type: "file" } };
    throw new Error(`rota inesperada: ${url}`);
  });

  const anonymous = connector(http, null);
  const info = await anonymous.getRepository("Edrim2", "Nexora-IA");
  assert.equal(info.defaultBranch, "main");
  assert.equal(await anonymous.readFile("Edrim2", "Nexora-IA", "README.md"), "ola");
  assert.equal(http.calls[0].headers.Authorization, undefined);
});

test("importInto sem token usa raw.githubusercontent (sem limite da API)", async () => {
  const { MemoryWorkspace } = await import("../src/devintelligence/MemoryWorkspace.ts");
  // Sem o snapshot (fetch falha), o caminho por API/raw é exercitado offline.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("sem rede"); }) as unknown as typeof fetch;
  const http = new FakeHttp(url => {
    if (url.endsWith("/repos/Edrim2/Nexora-IA")) {
      return { json: { name: "Nexora-IA", full_name: "Edrim2/Nexora-IA", default_branch: "main", owner: { login: "Edrim2" } } };
    }
    if (url.includes("/git/trees/main?recursive=1")) {
      return { json: { tree: [
        { path: "README.md", type: "blob", sha: "1" },
        { path: "src/a.ts", type: "blob", sha: "2" },
        { path: "src", type: "tree", sha: "3" }
      ] } };
    }
    if (url.startsWith("https://raw.githubusercontent.com/Edrim2/Nexora-IA/main/")) {
      return { text: `conteúdo de ${url}` };
    }
    throw new Error(`rota inesperada: ${url}`);
  });

  const workspace = new MemoryWorkspace("teste");
  const result = await connector(http, null).importInto(workspace, "Edrim2", "Nexora-IA", undefined, 10);

  assert.equal(result.imported, 2);
  assert.equal(result.skipped, 0);
  assert.match(workspace.toJSON()["README.md"], /raw\.githubusercontent\.com/);
  assert.ok(http.calls.every(call => !call.url.includes("/contents/")));
  globalThis.fetch = originalFetch;
});

test("mergePullRequest, closePullRequest, comentários e createIssue", async () => {
  const http = new FakeHttp((url, method, body) => {
    if (url.endsWith("/pulls/5/merge") && method === "PUT") {
      assert.deepEqual(JSON.parse(String(body)), { merge_method: "squash" });
      return { json: { merged: true, sha: "abc123", message: "Pull Request merged" } };
    }
    if (url.endsWith("/pulls/6") && method === "PATCH") {
      assert.deepEqual(JSON.parse(String(body)), { state: "closed" });
      return { text: "" };
    }
    if (url.includes("/issues/5/comments") && method === "GET") {
      return { json: [{ id: 1, user: { login: "Edrim2" }, body: "revisado", html_url: "https://x/1" }] };
    }
    if (url.endsWith("/issues") && method === "POST") {
      assert.match(String(body), /falha na missão/);
      return { json: { number: 9, title: "Falha", state: "open", body: "falha na missão", labels: [], user: { login: "Edrim2" } } };
    }
    throw new Error(`rota inesperada: ${method} ${url}`);
  });

  const c = connector(http);
  const merged = await c.mergePullRequest("Edrim2", "Nexora-IA", 5, { method: "squash" });
  assert.equal(merged.merged, true);
  assert.equal(merged.sha, "abc123");

  await c.closePullRequest("Edrim2", "Nexora-IA", 6);

  const comments = await c.listIssueComments("Edrim2", "Nexora-IA", 5);
  assert.equal(comments[0].body, "revisado");

  const issue = await c.createIssue("Edrim2", "Nexora-IA", { title: "Falha", body: "falha na missão" });
  assert.equal(issue.number, 9);
  assert.equal(issue.isPullRequest, false);
});

test("getAuthenticatedUser valida o token e devolve o login", async () => {
  const http = new FakeHttp(url => {
    assert.ok(url.endsWith("/user"), url);
    return { json: { login: "Edrim2", name: "Edrim", avatar_url: "https://x/avatar.png" } };
  });

  const user = await connector(http).getAuthenticatedUser();
  assert.equal(user.login, "Edrim2");
  assert.equal(user.name, "Edrim");
  assert.equal(http.calls[0].headers.Authorization, `Bearer ${FAKE_TOKEN}`);

  await assert.rejects(() => connector(http, null).getAuthenticatedUser(), /Token GitHub ausente/);
});
