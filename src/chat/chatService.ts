/**
 * Um turno de conversa da NEXORA: comandos de memória, leitura de páginas,
 * prompt de sistema com memórias e geração pelo Core. Sem respostas simuladas.
 */
import { getAiCore } from "../ai/aiSettings.ts";
import type { NexoraCore } from "../core/NexoraCore.ts";
import type { ChatMessage } from "../ai/types.ts";
import { buildSystemPrompt } from "./nexoraPersona.ts";
import { clearFacts, loadFacts, parseMemoryCommand, saveFact, type KeyValueStore } from "./memory.ts";
import { extractUrls, fetchPageText, type PageFetcher } from "./webReader.ts";
import { stripMarkdown } from "./markdown.ts";
import { linuxVm } from "../studio/linuxVm.ts";

export interface ChatTurnOptions {
  history: ChatMessage[];
  signal?: AbortSignal;
  maxTokens?: number;
  store?: KeyValueStore;
  fetcher?: PageFetcher;
}

export interface ChatTurnResult {
  text: string;
  /** Endereços lidos com sucesso e usados como fonte nesta resposta. */
  sources: string[];
  /** Endereços que o app tentou abrir e não conseguiu, com o motivo. */
  failures: string[];
  kind: "answer" | "memory-saved" | "memory-cleared";
}

export async function runChatTurn(
  input: string,
  options: ChatTurnOptions,
  core?: NexoraCore
): Promise<ChatTurnResult> {
  const message = input.trim();
  if (!message) throw new Error("Digite uma mensagem antes de enviar.");

  const command = parseMemoryCommand(message);
  if (command?.type === "remember") {
    saveFact(command.fact, options.store);
    return { text: `Anotado. Vou lembrar disso: ${command.fact}`, sources: [], failures: [], kind: "memory-saved" };
  }
  if (command?.type === "forget") {
    clearFacts(options.store);
    return { text: "Memória apagada.", sources: [], failures: [], kind: "memory-cleared" };
  }

  // Comando direto no terminal Linux embutido.
  const shellMatch = message.match(/^(?:\/sh|\/terminal|!sh)\s+([\s\S]+)/i);
  if (shellMatch) {
    const cmd = shellMatch[1].trim();
    try {
      const out = await linuxVm.runCommand(cmd, { timeoutMs: 120000 });
      return { text: `$ ${cmd}\n${out || "(sem saída)"}`, sources: [], failures: [], kind: "answer" };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { text: `$ ${cmd}\n[erro] ${msg}`, sources: [], failures: [], kind: "answer" };
    }
  }

  const sources: string[] = [];
  const failures: string[] = [];
  const pageBlocks: string[] = [];

  for (const url of extractUrls(message)) {
    try {
      const page = await fetchPageText(url, options.fetcher);
      sources.push(page.url);
      pageBlocks.push(`[${page.url}]\n${page.text}`);
    } catch (error) {
      failures.push(`${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  let prompt = message;
  if (pageBlocks.length > 0) {
    prompt += `\n\nConteúdo das páginas consultadas (use somente isto como fonte):\n\n${pageBlocks.join("\n\n")}`;
  }
  if (failures.length > 0) {
    prompt += `\n\nO app NÃO conseguiu abrir estes endereços, então você não tem o conteúdo deles: ${failures.join("; ")}. Diga isso ao usuário e não descreva o conteúdo.`;
  }

  const result = await (core ?? getAiCore()).generate(
    prompt,
    {
      history: options.history.map(({ role, content }) => ({ role, content })),
      signal: options.signal,
      maxTokens: options.maxTokens,
      systemPrompt: buildSystemPrompt(loadFacts(options.store))
    },
    // Provedor escolhido nas Configurações (padrão: NEXORA próprio) com fallback real.
    "auto"
  );

  return { text: stripMarkdown(result.text), sources, failures, kind: "answer" };
}
