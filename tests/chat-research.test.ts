import test from "node:test";
import assert from "node:assert/strict";

import {
  buildResearchPrompt,
  parseResearchCommand,
  readSearxngUrl,
  runWebResearch,
  type WebResearchOutcome
} from "../src/chat/chatResearch.ts";
import { runChatTurn } from "../src/chat/chatService.ts";
import type { SearchProvider, SearchResult } from "../src/research/SearchProvider.ts";
import type { NexoraCore } from "../src/core/NexoraCore.ts";

function provider(results: SearchResult[], available = true): SearchProvider {
  return {
    id: "searxng",
    label: "SearXNG (teste)",
    available: async () => available,
    search: async () => results
  };
}

const RESULTS: SearchResult[] = [
  { title: "Node.js — Releases", url: "https://nodejs.org/en/about/previous-releases", snippet: "Versão atual LTS 24", source: "searxng" },
  { title: "Duplicado", url: "https://nodejs.org/en/about/previous-releases", snippet: "repetido", source: "searxng" },
  { title: "Inválido", url: "ftp://exemplo.com/arquivo", snippet: "não é http", source: "searxng" },
  { title: "Documentação", url: "https://nodejs.org/docs/latest/api/", snippet: "API docs", source: "searxng" }
];

test("parseResearchCommand reconhece comando explícito e pedidos naturais", () => {
  assert.equal(parseResearchCommand("/pesquisar versão atual do node"), "versão atual do node");
  assert.equal(parseResearchCommand("/buscar \"gatos\"?"), "gatos");
  assert.equal(parseResearchCommand("pesquise sobre a história do Brasil?"), "a história do Brasil");
  assert.equal(parseResearchCommand("pesquise na web preço do dólar hoje"), "preço do dólar hoje");
  assert.equal(parseResearchCommand("busque na web por receitas de bolo"), "receitas de bolo");
  assert.equal(parseResearchCommand("procure na internet notícias de tecnologia"), "notícias de tecnologia");
});

test("parseResearchCommand não dispara em conversa normal nem consulta curta", () => {
  for (const message of [
    "busque o erro no código do projeto",
    "como faço para pesquisar no google?",
    "pesquise",
    "/pesquisar a",
    "qual a diferença entre node e deno?",
    "o que é um repositório git?"
  ]) {
    assert.equal(parseResearchCommand(message), null, message);
  }
});

test("readSearxngUrl lê a configuração salva", () => {
  assert.equal(readSearxngUrl({ getItem: key => key === "nexora.searxng.url" ? " http://127.0.0.1:8080/ " : null }), "http://127.0.0.1:8080/");
  assert.equal(readSearxngUrl({ getItem: () => null }), "");
});

test("runWebResearch busca, deduplica, baixa páginas e relata falhas sem interromper", async () => {
  const outcome = await runWebResearch("versão atual do node", {
    provider: provider(RESULTS),
    pageLimit: 2,
    fetcher: async url => {
      if (url.includes("/docs/")) throw new Error("HTTP 403");
      return { ok: true, status: 200, text: `<html><body><p>Conteúdo de ${url}</p></body></html>` };
    }
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.query, "versão atual do node");
  assert.deepEqual(outcome.results.map(item => item.url), [
    "https://nodejs.org/en/about/previous-releases",
    "https://nodejs.org/docs/latest/api/"
  ]);
  assert.equal(outcome.pages.length, 1);
  assert.match(outcome.pages[0].text, /Conteúdo de https:\/\/nodejs\.org\/en\/about\/previous-releases/);
  assert.equal(outcome.failures.length, 1);
  assert.match(outcome.failures[0], /HTTP 403/);
});

test("runWebResearch é honesto sem provedor, sem disponibilidade ou sem resultados", async () => {
  const noConfig = await runWebResearch("node", { searxngUrl: "", provider: undefined });
  assert.equal(noConfig.ok, false);
  assert.match(noConfig.error ?? "", /SearXNG/);

  const down = await runWebResearch("node", { provider: provider(RESULTS, false) });
  assert.equal(down.ok, false);
  assert.match(down.error ?? "", /não respondeu/);

  const empty = await runWebResearch("node", { provider: provider([]) });
  assert.equal(empty.ok, false);
  assert.match(empty.error ?? "", /Nenhum resultado/);

  const short = await runWebResearch("x", { provider: provider(RESULTS) });
  assert.equal(short.ok, false);
});

test("buildResearchPrompt inclui resultados, conteúdo, falhas e regras de citação", () => {
  const outcome: WebResearchOutcome = {
    ok: true,
    query: "versão atual do node",
    results: RESULTS.slice(0, 2),
    pages: [{ url: RESULTS[0].url, title: RESULTS[0].title, text: "Página oficial" }],
    failures: ["https://exemplo.com: HTTP 500"]
  };
  const prompt = buildResearchPrompt(outcome.query, outcome);
  assert.match(prompt, /\[1\] Node\.js — Releases — https:\/\/nodejs\.org\/en\/about\/previous-releases/);
  assert.match(prompt, /Trecho: Versão atual LTS 24/);
  assert.match(prompt, /Página oficial/);
  assert.match(prompt, /HTTP 500/);
  assert.match(prompt, /Use SOMENTE/);
  assert.match(prompt, /Nunca invente/);
  assert.match(prompt, /\[n\]/);
});

test("runChatTurn integra a pesquisa: injeta evidências e devolve fontes", async () => {
  let capturedPrompt = "";
  let capturedSystem = "";
  const core = {
    generate: async (prompt: string, options: { systemPrompt?: string }) => {
      capturedPrompt = prompt;
      capturedSystem = options.systemPrompt ?? "";
      return { text: "A versão atual é a 24 [1]." };
    }
  } as unknown as NexoraCore;

  const fetcher = async (url: string) => ({ ok: true, status: 200, text: `<p>Página ${url}</p>` });
  const result = await runChatTurn(
    "/pesquisar versão atual do node",
    {
      history: [],
      searchProvider: provider(RESULTS),
      searxngUrl: "http://127.0.0.1:8080",
      fetcher
    },
    core
  );

  assert.equal(result.text, "A versão atual é a 24 [1].");
  assert.deepEqual(result.sources, [
    "https://nodejs.org/en/about/previous-releases",
    "https://nodejs.org/docs/latest/api/"
  ]);
  assert.match(capturedPrompt, /Pesquisa web \(SearXNG\) já realizada pelo app/);
  assert.match(capturedPrompt, /\[1\] Node\.js — Releases/);
  assert.match(capturedPrompt, /Página https:\/\/nodejs\.org/);
  assert.match(capturedSystem, /NEXORA/);
});

test("runChatTurn sem provedor de busca responde honesto e não chama o modelo", async () => {
  let called = false;
  const core = {
    generate: async () => { called = true; return { text: "não deveria" }; }
  } as unknown as NexoraCore;
  const result = await runChatTurn(
    "pesquise sobre o node 24",
    {
      history: [],
      searchProvider: provider([], false),
      searxngUrl: "http://127.0.0.1:8080",
      fetcher: async () => ({ ok: true, status: 200, text: "x" })
    },
    core
  );
  assert.equal(called, false);
  assert.match(result.text, /Não consegui concluir a pesquisa/);
  assert.match(result.text, /não respondeu/);
  assert.deepEqual(result.sources, []);
});
