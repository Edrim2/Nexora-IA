import test from "node:test";
import assert from "node:assert/strict";

import { routeRequest, type CoreEnv } from "../src/router.ts";
import type { CoreDatabase } from "../src/limits.ts";
import worker from "../src/index.ts";

const baseEnv: CoreEnv = {
  NEXORA_API_KEY: "nxr_secret",
  NEXORA_MODEL: "nexora-1",
  CLOUD_API_URL: "https://upstream.example/v1/chat/completions",
  CLOUD_API_KEY: "upstream",
  CLOUD_MODEL: "modelo"
};

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`https://nexora.example${path}`, init);
}

function fakeDb(): { db: CoreDatabase; count: () => number } {
  let counter = 0;
  return {
    count: () => counter,
    db: {
      prepare: () => ({
        bind: () => ({
          async first() {
            counter++;
            return { request_count: counter };
          }
        })
      })
    }
  };
}

test("rate limit bloqueia quando o D1 está configurado", async () => {
  const { db } = fakeDb();
  const env: CoreEnv = { ...baseEnv, DB: db, RATE_LIMIT: "1" };
  const headers = { Authorization: "Bearer nxr_secret" };

  const first = await routeRequest(request("/v1/models", { headers }), env);
  assert.equal(first.status, 200);

  const second = await routeRequest(request("/v1/models", { headers }), env);
  assert.equal(second.status, 429);
  const body = await second.json() as { error: { message: string } };
  assert.match(body.error.message, /Limite de requisições/);
});

test("rate limit usa IP do header e não derruba o gateway se o banco falhar", async () => {
  const { db } = fakeDb();
  const env: CoreEnv = { ...baseEnv, DB: db, RATE_LIMIT: "1" };
  const headers = { Authorization: "Bearer nxr_secret", "CF-Connecting-IP": "1.2.3.4" };

  assert.equal((await routeRequest(request("/v1/models", { headers }), env)).status, 200);
  assert.equal((await routeRequest(request("/v1/models", { headers }), env)).status, 429);

  const broken: CoreEnv = {
    ...baseEnv,
    DB: { prepare: () => { throw new Error("banco fora"); } } as unknown as CoreDatabase
  };
  assert.equal((await routeRequest(request("/v1/models", { headers: { Authorization: "Bearer nxr_secret" } }), broken)).status, 200);
});

test("sem banco configurado não aplica rate limit", async () => {
  const headers = { Authorization: "Bearer nxr_secret" };
  for (let i = 0; i < 3; i++) {
    assert.equal((await routeRequest(request("/v1/models", { headers }), baseEnv)).status, 200);
  }
});

test("CORS reflete apenas a origem permitida", async () => {
  const env: CoreEnv = { ...baseEnv, ALLOWED_ORIGINS: "https://localhost,https://app.exemplo.com" };

  const allowed = await worker.fetch(
    new Request("https://nexora.example/api/health", { headers: { Origin: "https://localhost" } }),
    env
  );
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://localhost");

  const blocked = await worker.fetch(
    new Request("https://nexora.example/api/health", { headers: { Origin: "https://malicioso.com" } }),
    env
  );
  assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), null);

  const wildcard = await worker.fetch(
    new Request("https://nexora.example/api/health", { headers: { Origin: "https://qualquer.com" } }),
    baseEnv
  );
  assert.equal(wildcard.headers.get("Access-Control-Allow-Origin"), "*");
});
