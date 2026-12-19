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
import { loadAiSettings } from "../ai/aiSettings.ts";
import { GitHubConnector, MemoryWorkspace } from "../devintelligence/index.ts";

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

  // Agente autônomo: clona repo (se houver link) e executa comandos no terminal.
  const agentMatch = message.match(/^(?:\/agente|\/auto)\s+([\s\S]+)/i);
  const settings = loadAiSettings();
  const repoLink = message.match(/https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
  const wantsTerminalAction = /\b(terminal|comando|shell|bash|repo|repositorio|repositório|github|git|clone|clonar|arquivo|pasta|diretorio|diretório|c[oó]digo|projeto|build|compile|npm|node|python|ls|cat|mkdir)\b/i.test(message)
    || Boolean(repoLink);
  const shouldAutoAgent = Boolean(agentMatch) || (settings.terminalAutonomy && wantsTerminalAction);

  if (shouldAutoAgent) {
    const goal = agentMatch ? agentMatch[1].trim() : message;
    const lines: string[] = [];
    try {
      // Clone/importa repo se foi mencionado.
      const urlMatch = goal.match(/https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
      const plainRepo = !urlMatch ? goal.match(/\bgithub\.com\/([^/\s]+)\/([^/\s#?]+)/i) : null;
      const repoMatch = urlMatch || plainRepo;
      if (repoMatch) {
        const owner = repoMatch[1];
        const repo = repoMatch[2].replace(/\.git$/i, "");
        lines.push(`[terminal] Importando ${owner}/${repo}...`);
        const connector = new GitHubConnector({ tokenProvider: () => null });
        const ws = new MemoryWorkspace(`${owner}/${repo}`);
        const imported = await connector.importInto(ws, owner, repo, undefined, 200);
        await linuxVm.boot();
        await linuxVm.pushProjectToVm(ws.toJSON());
        lines.push(`[terminal] Repositório importado: ${imported.imported} arquivo(s) em /workspace.`);
      } else {
        await linuxVm.boot();
      }

      const maxSteps = settings.terminalAutonomy ? 12 : 6;
      let lastOutput = "";
      for (let step = 0; step < maxSteps; step++) {
        const prompt = lastOutput
          ? `Objetivo do usuário: ${goal}\n\nSaída do último comando:\n${lastOutput.slice(-4000)}\n\nResponda APENAS com o próximo comando shell. Se terminou, responda DONE.`
          : `Objetivo do usuário: ${goal}\n\nArquivos estão em /workspace quando houver projeto. Responda APENAS com o primeiro comando shell. Se terminou, responda DONE.`;
        const result = await (core ?? getAiCore()).generate(
          prompt,
          {
            history: options.history.map(({ role, content }) => ({ role, content })),
            signal: options.signal,
            maxTokens: 220,
            temperature: 0.2,
            systemPrompt:
              "Você é um agente de terminal Linux dentro do NEXORA. " +
              "Responda SOMENTE com um comando shell seguro por vez. Sem markdown. Sem explicação. " +
              "Use comandos compatíveis com BusyBox. O projeto fica em /workspace. " +
              "Pode usar ls, cat, mkdir, cp, mv, echo, printf, sed, grep, find, pwd, touch, rm de arquivos específicos. " +
              "Não use sudo. Não use rm -rf /. Quando concluir o objetivo, responda DONE."
          },
          "auto"
        );
        const cmd = stripMarkdown(result.text).trim().split("\n")[0]?.trim().replace(/^`+|`+$/g, "") ?? "";
        if (!cmd || cmd.toUpperCase() === "DONE") {
          lines.push("[terminal] Concluído.");
          break;
        }
        lines.push(`$ ${cmd}`);
        try {
          const out = await linuxVm.runCommand(cmd, { timeoutMs: 120000 });
          const shown = out || "(sem saída)";
          lines.push(shown);
          lastOutput = shown;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          lines.push(`[erro] ${msg}`);
          lastOutput = `[erro] ${msg}`;
        }
      }
      return { text: lines.join("\n"), sources: [], failures: [], kind: "answer" };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      lines.push(`[erro] ${msg}`);
      return { text: lines.join("\n"), sources: [], failures: [], kind: "answer" };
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
