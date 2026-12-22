/**
 * Nexora Dev Core local — ponte HTTP para execução de comandos autorizados.
 *
 * Bind SOMENTE em 127.0.0.1. Sem autenticação externa; só local.
 * A app envia `authorized: true`; a ponte revalida allowlist + confinamento.
 * Nenhum token é repassado (variáveis sensíveis são filtradas).
 *
 * Uso: node agent/src/serve.ts <workspaceRoot> [porta=9932]
 *
 * Contrato (casa com `LocalAgentBridgeRunner` em src/devintelligence/TestRunner.ts):
 *   GET  /health            -> { ok: true, ... }
 *   POST /run { command, cwd, timeoutMs, authorized } -> CommandResult
 *   GET  /fs/list?dir=.     -> { files: ["src/a.ts", ...] }
 *   GET  /fs/read?path=...  -> { path, content }
 *   POST /fs/write { path, content } -> { ok: true }
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";

import { NodeCommandRunner } from "./NodeCommandRunner.ts";
import { DEFAULT_TEST_POLICY } from "../../src/devintelligence/TestRunner.ts";
import { DEV_MISSION_POLICY } from "../../src/devintelligence/policies.ts";

const root = path.resolve(process.argv[2] ?? ".");
const port = Number(process.argv[3] ?? 9932);
// `NEXORA_DEV_CORE_POLICY=dev` libera a allowlist de desenvolvimento
// (node, npm, git, python, go...). O padrão continua sendo a de testes.
const policy = process.env.NEXORA_DEV_CORE_POLICY === "dev" ? DEV_MISSION_POLICY : DEFAULT_TEST_POLICY;
const runner = new NodeCommandRunner(root, policy);

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_LIST_ENTRIES = 5000;
const IGNORED_DIRECTORIES = new Set([".git", "node_modules", "dist", "build", ".gradle", "release"]);

/** Resolve um caminho relativo dentro do workspace (bloqueia traversal). */
function resolveInside(relative: string): string {
  const absolute = path.resolve(root, relative);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    throw new Error(`Caminho fora do workspace bloqueado: ${relative}`);
  }
  return absolute;
}

/** Lista arquivos do workspace (relativos), com limite. */
async function listFiles(directory = "."): Promise<string[]> {
  const base = resolveInside(directory);
  const files: string[] = [];

  async function walk(current: string): Promise<void> {
    if (files.length >= MAX_LIST_ENTRIES) return;
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= MAX_LIST_ENTRIES) return;
      const full = path.join(current, entry.name);
      const relative = path.relative(root, full);
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name)) continue;
        await walk(full);
      } else if (entry.isFile()) {
        files.push(relative);
      }
    }
  }

  const stat = await fs.stat(base);
  if (stat.isFile()) return [path.relative(root, base)];
  await walk(base);
  return files;
}

async function readFileInside(relative: string): Promise<string> {
  const absolute = resolveInside(relative);
  const stat = await fs.stat(absolute);
  if (!stat.isFile()) throw new Error(`Não é arquivo: ${relative}`);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`Arquivo grande demais (${stat.size} bytes).`);
  return fs.readFile(absolute, "utf8");
}

async function writeFileInside(relative: string, content: string): Promise<void> {
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) throw new Error("Conteúdo grande demais.");
  const absolute = resolveInside(relative);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, content, "utf8");
}

function jsonResponse(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", ...CORS });
  res.end(JSON.stringify(data));
}

// CORS para a WebView Capacitor (origem https://localhost) e web local.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

  // preflight CORS não-bloqueante
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json", ...CORS });
    res.end(JSON.stringify({ ok: true, name: "NEXORA DEV CORE", root, version: "0.1.0" }));
    return;
  }

  if (req.method === "GET" && url.pathname === "/fs/list") {
    void (async () => {
      try {
        jsonResponse(res, 200, { files: await listFiles(url.searchParams.get("dir") ?? ".") });
      } catch (error) {
        jsonResponse(res, 400, { error: error instanceof Error ? error.message : "erro" });
      }
    })();
    return;
  }

  if (req.method === "GET" && url.pathname === "/fs/read") {
    void (async () => {
      const relative = url.searchParams.get("path") ?? "";
      try {
        jsonResponse(res, 200, { path: relative, content: await readFileInside(relative) });
      } catch (error) {
        jsonResponse(res, 404, { error: error instanceof Error ? error.message : "erro" });
      }
    })();
    return;
  }

  if (req.method === "POST" && url.pathname === "/fs/write") {
    let body = "";
    req.on("data", chunk => {
      body += String(chunk);
      if (body.length > MAX_FILE_BYTES * 2) req.destroy();
    });
    req.on("end", () => {
      void (async () => {
        try {
          const parsed = JSON.parse(body || "{}") as { path?: unknown; content?: unknown };
          if (typeof parsed.path !== "string" || typeof parsed.content !== "string") {
            jsonResponse(res, 400, { error: "path e content são obrigatórios" });
            return;
          }
          await writeFileInside(parsed.path, parsed.content);
          jsonResponse(res, 200, { ok: true });
        } catch (error) {
          jsonResponse(res, 400, { error: error instanceof Error ? error.message : "erro" });
        }
      })();
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/run") {
    let body = "";
    req.on("data", chunk => { body += String(chunk); });
    req.on("end", () => {
      void (async () => {
        try {
          const parsed = JSON.parse(body || "{}") as {
            command?: unknown; cwd?: unknown; timeoutMs?: unknown; authorized?: unknown; env?: unknown;
          };

          if (typeof parsed.command !== "string" || parsed.command.trim() === "") {
            res.writeHead(400, { "Content-Type": "application/json", ...CORS });
            res.end(JSON.stringify({ status: "not-authorized", reason: "command obrigatório" }));
            return;
          }

          const result = await runner.run(parsed.command, {
            cwd: typeof parsed.cwd === "string" ? parsed.cwd : root,
            authorized: parsed.authorized === true,
            timeoutMs: typeof parsed.timeoutMs === "number" ? parsed.timeoutMs : undefined,
            env: sanitizeEnv(parsed.env)
          });

          res.writeHead(200, { "Content-Type": "application/json", ...CORS });
          res.end(JSON.stringify(result));
        } catch (error) {
          res.writeHead(400, { "Content-Type": "application/json", ...CORS });
          res.end(JSON.stringify({
            status: "not-authorized",
            reason: error instanceof Error ? error.message : "erro"
          }));
        }
      })();
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json", ...CORS });
  res.end(JSON.stringify({ error: "not found" }));
});

function sanitizeEnv(env: unknown): Record<string, string> | undefined {
  if (typeof env !== "object" || env === null) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
    if (typeof value === "string" && !/(token|secret|password|passwd|key|credential|auth)/i.test(key)) out[key] = value;
  }
  return out;
}

server.listen(port, "127.0.0.1", () => {
  process.stderr.write(`[nexora-dev-core] ouvindo em http://127.0.0.1:${port} workspace=${root}\n`);
});
