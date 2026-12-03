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
 */
import http from "node:http";
import path from "node:path";

import { NodeCommandRunner } from "./NodeCommandRunner.ts";

const root = path.resolve(process.argv[2] ?? ".");
const port = Number(process.argv[3] ?? 9932);
const runner = new NodeCommandRunner(root);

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
