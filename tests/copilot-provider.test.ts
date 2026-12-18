import test from "node:test";
import assert from "node:assert/strict";

import {
  COPILOT_DEFAULT_MODEL,
  COPILOT_INTEGRATION_ID,
  CopilotEngine
} from "../src/ai/CopilotEngine.ts";
import { aiFetch } from "../src/ai/aiFetch.ts";
import { normalizeAiSettings } from "../src/ai/aiSettings.ts";

function mockResponse(status: number, body: unknown): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => body
  } as unknown as Response;
}

test("CopilotEngine chama api.githubcopilot.com com headers do Copilot e Bearer", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return mockResponse(200, {
      model: "gpt-4o",
      choices: [{ message: { content: " resposta copilot " } }]
    });
  }) as typeof fetch;

  try {
    const engine = new CopilotEngine({ token: "github_pat_teste" });
    assert.equal(await engine.isAvailable(), true);
    const result = await engine.generate("olá", {
      history: [],
      systemPrompt: "sistema",
      maxTokens: 64,
      temperature: 0.2
    });

    assert.equal(result.text, "resposta copilot");
    assert.equal(result.provider, "cloud");
    assert.equal(result.model, "gpt-4o");

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.githubcopilot.com/chat/completions");
    assert.equal(calls[0].init?.method, "POST");
    const headers = calls[0].init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer github_pat_teste");
    assert.equal(headers["Copilot-Integration-Id"], COPILOT_INTEGRATION_ID);
    assert.equal(headers["Editor-Version"], "copilot/1.0.99");
    assert.equal(headers["User-Agent"], "copilot/1.0.99");
    assert.equal(headers["Editor-Plugin-Version"], undefined);
    assert.equal(headers["X-GitHub-Api-Version"], "2026-08-01");

    const body = JSON.parse(String(calls[0].init?.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      max_tokens: number;
      temperature: number;
    };
    assert.equal(body.model, "gpt-4o");
    assert.equal(body.messages[0].role, "system");
    assert.equal(body.messages[1].role, "user");
    assert.equal(body.max_tokens, 64);
    assert.equal(body.temperature, 0.2);
    assert.ok(!JSON.stringify(body).includes("models.github.ai"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CopilotEngine faz exchange quando o token direto é recusado", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const target = String(url);
    if (target === "https://api.github.com/copilot_internal/v2/token") {
      return mockResponse(200, {
        token: "tid=sessao-copilot",
        expires_at: Math.floor(Date.now() / 1000) + 1800,
        endpoints: { api: "https://api.individual.githubcopilot.com" }
      });
    }
    if (target === "https://api.githubcopilot.com/chat/completions") {
      return mockResponse(403, {
        error: { message: "Personal Access Tokens are not supported for this endpoint" }
      });
    }
    if (target === "https://api.individual.githubcopilot.com/chat/completions") {
      return mockResponse(200, {
        model: "gpt-4o",
        choices: [{ message: { content: "via exchange" } }]
      });
    }
    throw new Error(`URL inesperada: ${target}`);
  }) as typeof fetch;

  try {
    const engine = new CopilotEngine({ token: "ghu_token" });
    const result = await engine.generate("oi", { history: [] });
    assert.equal(result.text, "via exchange");

    assert.equal(calls.length, 3);
    assert.equal(calls[0].url, "https://api.githubcopilot.com/chat/completions");
    const exchangeHeaders = calls[1].init?.headers as Record<string, string>;
    assert.equal(exchangeHeaders.Authorization, "token ghu_token");
    assert.equal(calls[1].url, "https://api.github.com/copilot_internal/v2/token");
    const sessionHeaders = calls[2].init?.headers as Record<string, string>;
    assert.equal(sessionHeaders.Authorization, "Bearer tid=sessao-copilot");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CopilotEngine informa erro explícito sem simular e lista modelos", async () => {
  const originalFetch = globalThis.fetch;
  let mode: "list" | "error" = "list";

  globalThis.fetch = (async (url: string) => {
    if (String(url).endsWith("/models")) {
      return mockResponse(200, {
        data: [{ id: "gpt-4o" }, { id: "claude-sonnet-4.5" }, { id: "gpt-4o" }]
      });
    }
    if (mode === "error") {
      return mockResponse(401, { error: { message: "Bad credentials" } });
    }
    return mockResponse(500, {});
  }) as typeof fetch;

  try {
    const engine = new CopilotEngine({ token: "gho_x" });
    assert.deepEqual(await engine.listModels(), ["gpt-4o", "claude-sonnet-4.5"]);

    mode = "error";
    await assert.rejects(
      () => engine.generate("oi", { history: [] }),
      /token inválido.*401/i
    );

    const semToken = new CopilotEngine({ token: "" });
    assert.equal(await semToken.isAvailable(), false);
    await assert.rejects(
      () => semToken.generate("oi", { history: [] }),
      /token do GitHub não configurado/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CopilotEngine usa identidade VS Code para OAuth e identidade Copilot CLI para PAT", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];

  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const target = String(url);
    if (target === "https://api.githubcopilot.com/chat/completions") {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization === "Bearer gho_oauth") {
        return mockResponse(200, {
          model: "gpt-4o",
          choices: [{ message: { content: "oauth ok" } }]
        });
      }
      return mockResponse(400, {
        error: { message: "Personal Access Tokens are not supported for this endpoint" }
      });
    }
    throw new Error(`URL inesperada: ${target}`);
  }) as typeof fetch;

  try {
    const oauth = new CopilotEngine({ token: "gho_oauth" });
    const result = await oauth.generate("oi", { history: [] });
    assert.equal(result.text, "oauth ok");
    const oauthHeaders = (calls[0].init?.headers as Record<string, string>);
    assert.equal(oauthHeaders["Copilot-Integration-Id"], "vscode-chat");
    assert.match(oauthHeaders["Editor-Version"], /^vscode\//);
    assert.equal(oauthHeaders["Editor-Plugin-Version"], "copilot-chat/0.73.0");

    // PAT: usa identidade Copilot CLI e NÃO tenta exchange.
    calls.length = 0;
    const pat = new CopilotEngine({ token: "github_pat_sem_permissao" });
    await assert.rejects(
      () => pat.generate("oi", { history: [] }),
      /Personal Access Tokens are not supported.*Copilot Requests/i
    );
    assert.deepEqual(calls.map(c => c.url), ["https://api.githubcopilot.com/chat/completions"]);
    const patHeaders = (calls[0].init?.headers as Record<string, string>);
    assert.equal(patHeaders["Copilot-Integration-Id"], "copilot-developer-cli");
    assert.equal(patHeaders["Editor-Version"], "copilot/1.0.99");
    assert.equal(patHeaders["User-Agent"], "copilot/1.0.99");
    assert.equal(patHeaders["Editor-Plugin-Version"], undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("aiFetch converte falha de rede em mensagem clara em vez de Failed to fetch", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => aiFetch("https://exemplo.invalid/v1/models"),
      /Falha de conexão com o provedor de IA.*Failed to fetch/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("settings migram modelo antigo do GitHub Models e padrão do Copilot", () => {
  assert.equal(COPILOT_DEFAULT_MODEL, "gpt-4o");
  assert.equal(normalizeAiSettings({}).copilotModel, "gpt-4o");
  assert.equal(normalizeAiSettings({ copilotModel: "openai/gpt-4o" }).copilotModel, "gpt-4o");
  assert.equal(normalizeAiSettings({ copilotModel: "anthropic/claude-sonnet-4.5" }).copilotModel, "claude-sonnet-4.5");
  assert.equal(normalizeAiSettings({ copilotModel: "claude-sonnet-4.5" }).copilotModel, "claude-sonnet-4.5");
});
