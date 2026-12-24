import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { routeRequest, type CoreEnv } from "./router.ts";

function loadDotEnv(file = ".env"): void {
  try {
    const text = readFileSync(file, "utf8");
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const index = line.indexOf("=");
      if (index <= 0) continue;
      const key = line.slice(0, index).trim();
      let value = line.slice(index + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch {
    /* sem .env: usa variáveis do ambiente */
  }
}

loadDotEnv();

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "0.0.0.0";

const env: CoreEnv = {
  CORE_VERSION: process.env.CORE_VERSION ?? "0.1.0",
  CLOUD_API_URL: process.env.CLOUD_API_URL,
  CLOUD_API_KEY: process.env.CLOUD_API_KEY,
  CLOUD_MODEL: process.env.CLOUD_MODEL,
  NEXORA_API_KEY: process.env.NEXORA_API_KEY,
  NEXORA_MODEL: process.env.NEXORA_MODEL,
  NEXORA_UPSTREAM_MODEL: process.env.NEXORA_UPSTREAM_MODEL,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  RATE_LIMIT: process.env.RATE_LIMIT
};

const server = createServer(async (req, res) => {
  try {
    const method = req.method ?? "GET";
    const requestUrl = `http://${req.headers.host ?? `127.0.0.1:${port}`}${req.url ?? "/"}`;

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) headers.append(key, item);
      } else if (value !== undefined) {
        headers.set(key, value);
      }
    }

    let body: ArrayBuffer | undefined;
    if (method !== "GET" && method !== "HEAD") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      if (chunks.length > 0) {
        const merged = Buffer.concat(chunks);
        const bytes = new Uint8Array(merged.byteLength);
        bytes.set(merged);
        body = bytes.buffer;
      }
    }

    const request = new Request(requestUrl, { method, headers, body });
    const response = await routeRequest(request, env);

    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    const payload = await response.arrayBuffer();
    res.end(Buffer.from(payload));
  } catch {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: { message: "Erro interno do NEXORA CORE." } }));
  }
});

server.listen(port, host, () => {
  console.log(`NEXORA CORE ouvindo em http://${host}:${port}`);
  console.log(`Modelo público: ${env.NEXORA_MODEL ?? "nexora-1"}`);
});
