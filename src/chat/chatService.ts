/**
 * Um turno de conversa da NEXORA: comandos de memória, leitura de páginas,
 * prompt de sistema com memórias e geração pelo Core. Sem respostas simuladas.
 */
import { getAiCore, getModelForProvider, loadAiSettings } from "../ai/aiSettings.ts";
import { generateForRole } from "../ai/roleRouting.ts";
import type { NexoraCore } from "../core/NexoraCore.ts";
import type {
  ChatImageAttachment,
  ChatMessage,
  GenerateEvent,
  PermissionDecision,
  PermissionRequestView
} from "../ai/types.ts";
import { buildSystemPrompt } from "./nexoraPersona.ts";
import { clearFacts, loadFacts, parseMemoryCommand, saveFact, type KeyValueStore } from "./memory.ts";
import { StorageService } from "../storage/StorageService.ts";
import { buildProfileSystemPrompt } from "../storage/Profile.ts";
import { loadPendingSuggestions } from "../storage/autoMemory.ts";
import { extractUrls, fetchPageText, type PageFetcher } from "./webReader.ts";
import { buildResearchPrompt, parseResearchCommand, readSearxngUrl, runWebResearch, type WebResearchOutcome } from "./chatResearch.ts";
import type { SearchProvider } from "../research/SearchProvider.ts";
import { normalizeAssistantText } from "./assistantText.ts";
import { detectAutonomousIntent, extractRepo, isFreshWebBuildRequest, normalizeConversationalCommand } from "./chatIntent.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { importRepoToVm } from "../runtime/githubWorkspace.ts";
import { createVmMissionTerminal } from "../runtime/vmMissionTerminal.ts";
import { repoKey } from "../runtime/repoMemory.ts";
import { parseRepoRef } from "../runtime/repoName.ts";
import { verifyWorkspace } from "../runtime/verifyWorkspace.ts";
import {
  datasetSummary, loadStudyDataset, loadStudyState, mergeDataset, newStudyState,
  parseStudyCommand, recordToJsonl, saveStudyDataset, saveStudyState, splitDataset, summarizeStudy
} from "../runtime/study.ts";
import { runStudy } from "../runtime/studyRunner.ts";
import {
  normalizeMissionCommand,
  runMission,
  unsupportedCommandReason,
  type MissionEvent,
  type MissionResult
} from "../runtime/MissionRunner.ts";
import { loadAutonomy } from "../runtime/autonomy.ts";
import { compactMissionLog, filesFromMissionSteps } from "../runtime/missionFiles.ts";
import { fileKind } from "../runtime/fileKind.ts";
import { buildDeliveryReviewPrompt } from "../runtime/deliveryReview.ts";
import { loadWorkspaceSession, saveWorkspaceSession } from "../runtime/workspaceSession.ts";
import { publishWorkspaceChanges } from "../runtime/publishWorkspace.ts";
import { DevCoreWorkspace } from "../runtime/devCoreWorkspace.ts";
import { createRunnerTerminal } from "../runtime/runnerTerminal.ts";
import { appFetch } from "../app/capacitorFetch.ts";
import { DEV_MISSION_POLICY, GitHubConnector, LocalAgentBridgeRunner } from "../devintelligence/index.ts";
import { addLesson, findLessons, formatLessons, lessonsForScope, loadLessons, saveLessons } from "../runtime/lessons.ts";
import { runVerifiedMission, type VerifiedFile, type VerifiedMissionOptions, type VerifiedMissionResult } from "../runtime/verifiedMission.ts";
import { runWebBuildMission } from "../runtime/webBuildMission.ts";
import { describeToolchain, probeToolchain, resolveDevCoreUrl } from "../runtime/toolchainProbe.ts";
import { buildMissionContext } from "../runtime/missionContext.ts";
import { formatExamples, formatRecipes, promoteRecipe, retrieveSimilarExamples } from "../runtime/experience.ts";
import {
  activeSkillContext, formatSkillList, loadSkills, parseSkillCommand,
  parseSkillMarkdown, saveSkills, upsertSkill
} from "../runtime/skills.ts";
import { isBuiltinSkill } from "../runtime/builtinSkills.ts";

export interface ChatAttachment {
  name: string;
  content: string;
}

export interface ChatTurnOptions {
  history: ChatMessage[];
  signal?: AbortSignal;
  maxTokens?: number;
  store?: KeyValueStore;
  fetcher?: PageFetcher;
  /** Injeção para testes da pesquisa web do chat (padrão: SearXNG configurado). */
  searchProvider?: SearchProvider;
  searxngUrl?: string;
  /** Arquivos de texto anexados à mensagem (enviados no prompt, não no histórico). */
  attachments?: ChatAttachment[];
  /** Imagens anexadas à mensagem (enviadas como image_url ao provedor com visão). */
  images?: ChatImageAttachment[];
  /** Atualizações ao vivo do provedor (agente).
   */
  onEngineEvent?: (event: GenerateEvent) => void;
  /** Decide permissões pedidas pelo agente. */
  requestPermission?: (request: PermissionRequestView) => Promise<PermissionDecision>;
  /** Recebe o texto em pedaços (streaming). */
  onToken?: (delta: string) => void;
  /** Recebe os passos da missão autônoma em tempo real. */
  onProgress?: (event: MissionEvent) => void;
}

export interface ChatTurnFile {
  path: string;
  content: string;
  kind: string;
}

export interface ChatTurnResult {
  text: string;
  /** Endereços lidos com sucesso e usados como fonte nesta resposta. */
  sources: string[];
  /** Endereços que o app tentou abrir e não conseguiu, com o motivo. */
  failures: string[];
  /** Arquivos criados/alterados pela missão (viram cartões no chat). */
  files?: ChatTurnFile[];
  /** Evidência da verificação real, quando houve Dev Core. */
  verification?: string;
  /** true só quando a missão passou por todos os portões. */
  verified?: boolean;
  kind: "answer" | "memory-saved" | "memory-cleared";
}

export async function runChatTurn(
  input: string,
  options: ChatTurnOptions,
  core?: NexoraCore
): Promise<ChatTurnResult> {
  const message = input.trim();
  if (!message) throw new Error("Digite uma mensagem antes de enviar.");

  // Facilita iniciantes: converte linguagem natural em comando quando for claro.
  const routed = normalizeConversationalCommand(message);

  const command = parseMemoryCommand(routed);
  if (command?.type === "remember") {
    saveFact(command.fact, options.store);
    return { text: `Anotado. Vou lembrar disso: ${command.fact}`, sources: [], failures: [], kind: "memory-saved" };
  }
  if (command?.type === "forget") {
    clearFacts(options.store);
    return { text: "Memória apagada.", sources: [], failures: [], kind: "memory-cleared" };
  }

  if (/^\/(ajuda|help|comandos)$/i.test(routed)) {
    return {
      text: [
        "Comandos da NEXORA (você também pode falar em linguagem natural, sem decorar comandos):",
        "Exemplos: \"pesquisa na web sobre ...\", \"clona esse repositório ...\", \"verifica o projeto\", \"roda npm test no terminal\", \"envia as mudanças\".",
        "Você também pode pedir: \"corrija seu próprio código/repositório da NEXORA\" (ela importa o repo, tenta corrigir, verifica e te mostra o resultado; não publica sozinha).",
        "/sh <comando> — executa um comando no terminal Linux embutido.",
        "/agente <objetivo> ou /auto <objetivo> — a NEXORA trabalha sozinha no terminal até concluir.",
        "/missao <objetivo> — igual ao agente, com relatório de passos.",
        "/estudar <owner/repo> [--tarefas N] [--orcamento 2h] [--continuar] [--branch N] [--verificar] — roda tarefas de estudo e monta um dataset.",
        "/dataset — mostra o tamanho e a taxa de sucesso do dataset acumulado.",
        "/devcore [url] — diagnostica ou aponta o Dev Core (toolchain real) usado nas missões.",
        "/status — mostra o provedor, modelo, autonomia e memórias ativas.",
        "/importar <owner/repo> [branch] — traz o repositório para o workspace do chat.",
        "/verificar — roda os testes/checagens do projeto atual.",
        "/enviar [mensagem] — envia as alterações ao GitHub e abre um PR.",
        "/skill [owner/repo | on nome | off nome | remover nome] — instala e gerencia skills (SKILL.md) pelo chat.",
        "/splits — divide o dataset em treino/validação/teste e grava em /workspace/nexora-splits/.",
        "/lembrar <fato> e /esquecer — memória entre conversas.",
        "/pesquisar <consulta> — pesquisa na web pelo SearXNG configurado em Pesquisa e responde citando fontes (também funciona com “pesquise sobre ...” ou “busque na web ...”).",
        "Envie um link do GitHub junto do objetivo para a NEXORA importar o repositório antes de trabalhar.",
        "Você não precisa abrir o Terminal: missões, testes, correção e entrega de arquivos acontecem pelo chat.",
        "Com o Dev Core ativo, a verificação roda de verdade e o resultado aparece na resposta; sem ele, a VM embutida é usada."
      ].join("\n"),
      sources: [], failures: [], kind: "answer"
    };
  }

  // Skills instaláveis por link de repositório (instruções de prompt, não código).
  const skillCommand = parseSkillCommand(routed);
  if (skillCommand) {
    const skills = loadSkills();
    if (skillCommand.action === "list") {
      return { text: formatSkillList(skills), sources: [], failures: [], kind: "answer" };
    }
    if (skillCommand.action === "remove" || skillCommand.action === "enable" || skillCommand.action === "disable") {
      const target = (skillCommand.name ?? "").toLowerCase();
      const found = skills.some(skill => skill.name === target);
      if (!found) {
        return { text: `Skill "${target}" não encontrada. Use /skill para ver a lista.`, sources: [], failures: [], kind: "answer" };
      }
      const next = skillCommand.action === "remove" && !isBuiltinSkill(target)
        ? skills.filter(skill => skill.name !== target)
        : skills.map(skill => skill.name === target
          ? { ...skill, enabled: skillCommand.action === "enable" }
          : skill);
      saveSkills(next);
      const verb = skillCommand.action === "remove"
        ? (isBuiltinSkill(target) ? "desativada (skill interna)" : "removida")
        : skillCommand.action === "enable" ? "ativada" : "desativada";
      return { text: `Skill "${target}" ${verb}.`, sources: [], failures: [], kind: "answer" };
    }
    if (!skillCommand.repo) {
      return {
        text: "Use /skill owner/repo ou /skill https://github.com/owner/repo para instalar o SKILL.md.",
        sources: [], failures: [], kind: "answer"
      };
    }
    const { owner, repo, branch } = skillCommand.repo;
    const candidates = [branch ?? "main", "master"].filter((value, index, list) => list.indexOf(value) === index);
    const files = ["SKILL.md", "skill.md", "README.md"];
    let text = "";
    let usedUrl = "";
    for (const ref of candidates) {
      for (const file of files) {
        const url = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${file}`;
        try {
          const response = await appFetch(url);
          if (!response.ok) continue;
          const body = response.text;
          if (body.trim().length > 20 && !/^<!DOCTYPE html/i.test(body.trim())) {
            text = body;
            usedUrl = url;
            break;
          }
        } catch {
          // tenta próximo caminho
        }
      }
      if (text) break;
    }
    if (!text) {
      return {
        text: `Não consegui baixar SKILL.md de ${owner}/${repo}. Verifique se o repositório é público e tem SKILL.md ou README.md.`,
        sources: [], failures: [], kind: "answer"
      };
    }
    const skill = parseSkillMarkdown(text, `${owner}/${repo}`, usedUrl);
    saveSkills(upsertSkill(skills, skill));
    return {
      text: [
        `Skill "${skill.name}" instalada${skill.description ? `: ${skill.description}` : "."}`,
        skill.keywords.length > 0 ? `Ativa quando o pedido menciona: ${skill.keywords.join(", ")}.` : "Ativa em todos os pedidos.",
        "Use /skill para listar, /skill off nome para desativar e /skill remover nome para apagar."
      ].join("\n"),
      sources: [usedUrl], failures: [], kind: "answer"
    };
  }

  // Comando direto no terminal Linux embutido.
  const shellMatch = routed.match(/^(?:\/sh|\/terminal|!sh)\s+([\s\S]+)/i);
  if (shellMatch) {
    const cmd = normalizeMissionCommand(shellMatch[1]);
    const unsupported = unsupportedCommandReason(cmd);
    if (unsupported) {
      return { text: `$ ${cmd}\n${unsupported}`, sources: [], failures: [], kind: "answer" };
    }
    try {
      const shellSettings = loadAiSettings();
      const terminal = createVmMissionTerminal({
        importRepo: async (owner, repoName) => {
          const result = await importRepoToVm(owner, repoName, shellSettings.githubToken);
          return `Repositório ${owner}/${repoName} importado em /workspace (branch ${result.branch}, ${Object.keys(result.files).length} arquivos). Não há subpasta do repositório.`;
        }
      });
      const out = await terminal.run(cmd, { timeoutMs: 120000 });
      return { text: `$ ${cmd}\n${out || "(sem saída)"}`, sources: [], failures: [], kind: "answer" };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { text: `$ ${cmd}\n[erro] ${msg}`, sources: [], failures: [], kind: "answer" };
    }
  }

  const devCoreMatch = routed.match(/^\/devcore(?:\s+(\S+))?\s*$/i);
  if (devCoreMatch) {
    if (devCoreMatch[1]) {
      const target = /^(auto|reset|padrão|padrao)$/i.test(devCoreMatch[1]) ? "" : devCoreMatch[1].trim().replace(/\/+$/, "");
      try {
        if (target && !/^https?:\/\//i.test(target)) {
          return { text: "Use uma URL http:// ou https:// (ex.: http://127.0.0.1:9932), ou /devcore auto.", sources: [], failures: [], kind: "answer" };
        }
        localStorage.setItem("nexora.devcore.url", target);
      } catch {
        return { text: "Não foi possível salvar a URL do Dev Core.", sources: [], failures: [], kind: "answer" };
      }
    }
    const status = await probeToolchain();
    const lines = [describeToolchain(status)];
    if (status.mode !== "dev-core") {
      lines.push(
        "",
        "Para toolchain real no próprio celular (sem root), rode uma vez no Termux:",
        "scripts/android-devcore-termux.sh",
        "Ou aponte para um Dev Core rodando no seu PC/VPS: /devcore http://IP:9932",
        "Para voltar a detectar automaticamente: /devcore auto"
      );
    }
    return { text: lines.join("\n"), sources: [], failures: [], kind: "answer" };
  }

  if (/^\/status(\s|$)/i.test(routed)) {
    const settings = loadAiSettings();
    const toolchain = await probeToolchain();
    const autonomy = loadAutonomy();
    const allLessons = loadLessons();
    const lessons = allLessons.length;
    const recipes = allLessons.filter(lesson => lesson.source === "missao-verificada").length;
    const dataset = datasetSummary(loadStudyDataset());
    const profile = new StorageService().loadProfile();
    const pendingMemories = loadPendingSuggestions().length;
    return {
      text: [
        `Provedor: ${settings.provider} · modelo: ${getModelForProvider(settings)}`,
        `Papéis: planejador ${settings.roles.planModel || "padrão"} · executor ${settings.roles.coderModel || "padrão"} · revisor ${settings.roles.reviewerModel || "padrão"}`,
        describeToolchain(toolchain),
        `OpenCode: ${settings.opencodeBaseUrl}${settings.opencodeUsername ? ` (usuário ${settings.opencodeUsername})` : ""}`,
        `Terminal autônomo: ${settings.terminalAutonomy ? "sim" : "não"} · até ${autonomy.maxSteps} passos`,
        `Token do GitHub: ${settings.githubToken ? "configurado" : "ausente"}`,
        `Lições aprendidas: ${lessons} (${recipes} receita(s) verificada(s))`,
        `Skills instaladas: ${loadSkills().length}`,
        `Pesquisa web (SearXNG): ${readSearxngUrl() ? "configurada" : "não configurada"}`,
        `Perfil: ${profile.name ? `nome ${profile.name}` : "sem nome"} · ${loadFacts(options.store).length} fato(s) do chat · ${pendingMemories} sugestão(ões) de memória pendente(s)`,
        `Dataset: ${dataset.total} registro(s) · ${dataset.rate}% de sucesso`
      ].join("\n"),
      sources: [], failures: [], kind: "answer"
    };
  }

  // Dataset local: resumo e splits sem precisar de terminal.
  if (/^\/dataset(\s|$)/i.test(routed)) {
    const summary = datasetSummary(loadStudyDataset());
    return {
      text: summary.total === 0
        ? "Nenhum registro acumulado ainda. Rode /estudar primeiro."
        : [
            `Dataset acumulado: ${summary.total} registro(s)`,
            `ok: ${summary.ok} · falhas: ${summary.failed} · taxa de sucesso: ${summary.rate}%`
          ].join("\n"),
      sources: [], failures: [], kind: "answer"
    };
  }

  if (/^\/splits(\s|$)/i.test(routed)) {
    const jsonl = loadStudyDataset();
    const summary = datasetSummary(jsonl);
    if (summary.total === 0) {
      return { text: "Nenhum registro acumulado ainda. Rode /estudar primeiro.", sources: [], failures: [], kind: "answer" };
    }
    try {
      const splits = splitDataset(jsonl);
      await linuxVm.boot();
      await linuxVm.writeWorkspaceFile("nexora-splits/train.jsonl", splits.train.map(recordToJsonl).join("\n") + "\n");
      await linuxVm.writeWorkspaceFile("nexora-splits/val.jsonl", splits.val.map(recordToJsonl).join("\n") + "\n");
      await linuxVm.writeWorkspaceFile("nexora-splits/test.jsonl", splits.test.map(recordToJsonl).join("\n") + "\n");
      return {
        text: [
          `Splits gerados (seed 42) de ${summary.total} registro(s):`,
          `train: ${splits.train.length} · val: ${splits.val.length} · test: ${splits.test.length}`,
          "Salvos em /workspace/nexora-splits/ (train.jsonl, val.jsonl, test.jsonl)."
        ].join("\n"),
        sources: [], failures: [], kind: "answer"
      };
    } catch (error) {
      return {
        text: `[erro] ${error instanceof Error ? error.message : "Falha ao gerar splits."}`,
        sources: [], failures: [], kind: "answer"
      };
    }
  }

  // ------------------------------------------- workspace do chat (sem Terminal)

  const importarMatch = routed.match(/^\/importar\s+([^\s]+)(?:\s+([^\s]+))?\s*$/i);
  if (importarMatch) {
    const target = parseRepoRef(importarMatch[1]);
    if (!target) {
      return { text: "Use /importar owner/repo [branch]", sources: [], failures: [], kind: "answer" };
    }
    try {
      const importedRepo = await importRepoToVm(
        target.owner, target.repo, loadAiSettings().githubToken,
        { ref: importarMatch[2] || undefined, maxFiles: 250 }
      );
      saveWorkspaceSession({
        owner: target.owner,
        repo: target.repo,
        branch: importedRepo.branch,
        baseFiles: importedRepo.files
      });
      return {
        text: [
          `${target.owner}/${target.repo} importado (branch ${importedRepo.branch}, ${Object.keys(importedRepo.files).length} arquivos).`,
          "Sessão salva: /verificar, /enviar e as missões já usam esse repositório."
        ].join("\n"),
        sources: [], failures: [], kind: "answer"
      };
    } catch (error) {
      return {
        text: `[erro] ${error instanceof Error ? error.message : String(error)}`,
        sources: [], failures: [], kind: "answer"
      };
    }
  }

  if (/^\/verificar(\s|$)/i.test(routed)) {
    try {
      const result = await verifyWorkspace(await resolveDevCoreUrl());
      return { text: result.text, sources: [], failures: [], kind: "answer" };
    } catch (error) {
      return {
        text: `[erro] ${error instanceof Error ? error.message : String(error)}`,
        sources: [], failures: [], kind: "answer"
      };
    }
  }

  const enviarMatch = routed.match(/^\/enviar(?:\s+([\s\S]+))?$/i);
  if (enviarMatch) {
    const session = loadWorkspaceSession();
    if (!session) {
      return { text: "Importe um repositório antes: /importar owner/repo", sources: [], failures: [], kind: "answer" };
    }
    const token = loadAiSettings().githubToken;
    if (!token) {
      return { text: "Configure o token do GitHub em Configurações → IA.", sources: [], failures: [], kind: "answer" };
    }
    try {
      const current = await linuxVm.pullFromVm();
      const connector = new GitHubConnector({ tokenProvider: () => token });
      const description = (enviarMatch[1] ?? "").trim() || "alterações feitas pelo chat";
      const result = await publishWorkspaceChanges({
        connector,
        owner: session.owner,
        repo: session.repo,
        baseBranch: session.branch,
        baseFiles: session.baseFiles,
        currentFiles: current,
        message: `NEXORA: ${description.slice(0, 60)}`,
        prTitle: `NEXORA: ${description.slice(0, 70)}`,
        prBody: `Alterações feitas no chat da NEXORA.\n\n${description}`
      });
      return {
        text: result.pullRequest
          ? `Pull Request #${result.pullRequest.number} aberto: ${result.pullRequest.htmlUrl}`
          : `Commit enviado (${result.sha.slice(0, 7)}); o PR não foi criado.`,
        sources: [], failures: [], kind: "answer"
      };
    } catch (error) {
      return {
        text: `[erro] ${error instanceof Error ? error.message : String(error)}`,
        sources: [], failures: [], kind: "answer"
      };
    }
  }

  // Modo estudo: muitas tarefas curtas no repositório, com dataset e checkpoint.
  const studyCommand = parseStudyCommand(message);
  if (studyCommand) {
    const target = parseRepoRef(studyCommand.repoRef);
    if (!target) {
      return {
        text: "Use /estudar owner/repo [--tarefas N] [--orcamento 2h] [--continuar]",
        sources: [], failures: [], kind: "answer"
      };
    }

    const studySettings = loadAiSettings();
    const lines: string[] = [];
    const repoId = repoKey(target.owner, target.repo);

    try {
      lines.push(`[estudo] Importando ${target.owner}/${target.repo}...`);
      const imported = await importRepoToVm(target.owner, target.repo, studySettings.githubToken, {
        maxFiles: 250,
        ref: studyCommand.branch
      });
      await linuxVm.boot();
      lines.push(`[estudo] ${Object.keys(imported.files).length} arquivo(s) em /workspace (branch ${imported.branch}).`);

      const previous = studyCommand.continuePrevious ? loadStudyState() : null;
      const resumable = previous && previous.repo === repoId ? previous : null;
      const deadline = Date.now() + studyCommand.minutes * 60000;
      const state = resumable
        ? { ...resumable, deadline, status: "running" as const, maxTasks: Math.max(resumable.records.length + studyCommand.maxTasks, resumable.maxTasks) }
        : newStudyState({ repo: repoId, maxTasks: studyCommand.maxTasks, deadline });

      if (resumable) lines.push(`[estudo] Retomando: ${resumable.records.length} tarefa(s) já feitas.`);

      const finished = await runStudy({
        state,
        deps: {
          listFiles: () => Object.keys(imported.files),
          readFile: path => linuxVm.readWorkspaceFile(path),
          generateTask: async (file, content, previousTasks) => {
            const task = await generateForRole(
              core ?? getAiCore(), studySettings, "plan",
              [
                `Analise o arquivo ${file} abaixo e crie UMA tarefa curta, concreta e verificável`,
                "que um programador executaria nele: escrever um teste, corrigir um bug,",
                "refatorar uma função ou explicar com um exemplo.",
                previousTasks.length > 0
                  ? `NÃO repita nenhuma destas tarefas já feitas:\n${previousTasks.slice(-15).map(task => `- ${task}`).join("\n")}`
                  : "",
                "Responda apenas a tarefa, em uma frase, em português.",
                "",
                content
              ].filter(Boolean).join("\n"),
              { history: [], maxTokens: 200, temperature: 0.4 }
            );
            return task;
          },
          runTask: async (task, file) => {
            const missionResult = await runMission({
              goal: `${task}\n\nArquivo principal: ${file}`,
              autonomy: loadAutonomy(),
              plan: false,
              context: `Estudo do repositório ${repoId}. Trabalhe dentro de /workspace.`,
              shouldStop: () => options.signal?.aborted === true,
              lookupLesson: signature => findLessons(loadLessons(), signature, repoId).map(lesson => lesson.method),
              onLesson: lesson => {
                saveLessons(addLesson(loadLessons(), {
                  scope: repoId,
                  errorSignature: lesson.errorSignature,
                  method: lesson.method,
                  source: "estudo"
                }));
              },
              workspace: {
                read: path => linuxVm.readWorkspaceFile(path),
                write: async (path, content) => { await linuxVm.writeWorkspaceFile(path, content); }
              },
              ai: {
                generate: async (prompt, missionOptions) => generateForRole(
                  core ?? getAiCore(), studySettings, missionOptions?.role ?? "coder", prompt,
                  {
                    history: options.history.map(({ role, content }) => ({ role, content })),
                    signal: options.signal,
                    maxTokens: missionOptions?.maxTokens,
                    systemPrompt: missionOptions?.systemPrompt
                  }
                )
              },
              terminal: createVmMissionTerminal({
                importRepo: async (owner, repoName) => {
                  const result = await importRepoToVm(owner, repoName, studySettings.githubToken);
                  return `Repositório ${owner}/${repoName} importado em /workspace (${Object.keys(result.files).length} arquivos).`;
                }
              })
            });
            const evidence = missionResult.steps
              .map(step => `$ ${step.command}\n${step.output || step.error || ""}`)
              .join("\n\n")
              .slice(0, 2000);

            let verification = "";
            let ok = missionResult.ok;
            if (studyCommand.verify) {
              try {
                const devCoreUrl = (() => {
                  try { return localStorage.getItem("nexora.devcore.url") ?? ""; } catch { return ""; }
                })();
                const checked = await verifyWorkspace(devCoreUrl);
                verification = checked.text.slice(0, 2000);
                ok = ok && checked.ok;
              } catch (error) {
                verification = `[verificação falhou ao rodar] ${error instanceof Error ? error.message : "erro"}`;
              }
            }

            return { ok, summary: missionResult.summary, steps: missionResult.steps.length, evidence, verification };
          },
          onEvent: event => options.onProgress?.({
            type: event.type === "task" ? "command" : event.type === "error" ? "error" : "output",
            text: event.text
          }),
          checkpoint: saved => saveStudyState(saved),
          shouldStop: () => options.signal?.aborted === true
        }
      });

      // Acumula com o dataset anterior em vez de sobrescrever.
      const mergedDataset = mergeDataset(loadStudyDataset(), finished.records);
      saveStudyDataset(mergedDataset);
      try {
        await linuxVm.writeWorkspaceFile("nexora-study-dataset.jsonl", mergedDataset);
      } catch { /* o dataset local já foi salvo */ }

      const totalInDataset = mergedDataset.trim().split("\n").filter(Boolean).length;
      lines.push("", summarizeStudy(finished).text);
      lines.push(`Dataset acumulado: ${totalInDataset} registro(s).`);
      const lastRecords = finished.records.slice(-10);
      if (lastRecords.length > 0) {
        lines.push("", "Últimas tarefas:");
        for (const record of lastRecords) {
          lines.push(`#${record.index} ${record.file}: ${record.task.slice(0, 100)} → ${record.ok ? "ok" : "falhou"}`);
        }
      }
      if (finished.error) lines.push(`Motivo: ${finished.error}`);
      lines.push("Dataset salvo no armazenamento local e em nexora-study-dataset.jsonl no /workspace.");
      return { text: lines.join("\n"), sources: [], failures: [], kind: "answer" };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { text: `${lines.join("\n")}\n[erro] ${message}`.trim(), sources: [], failures: [], kind: "answer" };
    }
  }

  // Missão autônoma: só por comando explícito ou pedido claro de execução com repositório.
  const settings = loadAiSettings();
  const intent = detectAutonomousIntent(message, settings.terminalAutonomy);

  if (intent.autonomous) {
    const goal = intent.goal;
    const lines: string[] = [];
    const missionEvents: MissionEvent[] = [];
    try {
      let files: Record<string, string> | undefined;
      const preImported = new Set<string>();
      const repo = extractRepo(goal);
      if (repo) {
        lines.push(`[terminal] Importando ${repo.owner}/${repo.repo}...`);
        const result = await importRepoToVm(repo.owner, repo.repo, settings.githubToken, { maxFiles: 200 });
        files = result.files;
        preImported.add(`${repo.owner}/${repo.repo}`);
        saveWorkspaceSession({ owner: repo.owner, repo: repo.repo, branch: result.branch, baseFiles: files });
        lines.push(`[terminal] Repositório importado: ${Object.keys(files).length} arquivo(s) em /workspace.`);
      }
      await linuxVm.boot();
      const lessonScope = repo ? repoKey(repo.owner, repo.repo) : "geral";

      // Usa o Dev Core (toolchain real) automaticamente quando disponível.
      const devCoreTarget = await resolveDevCoreUrl();
      const devCoreWorkspace = devCoreTarget ? new DevCoreWorkspace(devCoreTarget, appFetch) : null;
      if (devCoreWorkspace && files) {
        for (const [filePath, content] of Object.entries(files)) {
          try { await devCoreWorkspace.write(filePath, content); } catch { /* segue */ }
        }
      }

      let lastResult: MissionResult | null = null;
      let delivered: VerifiedFile[] = [];
      let editCount = 0;
      const budgets = settings.budgets;
      const workspaceFiles = devCoreWorkspace
        ? await devCoreWorkspace.pullFiles()
        : await linuxVm.pullFromVm().catch(() => files ?? {});
      const contextFiles = Object.keys(workspaceFiles).length > 0 ? workspaceFiles : files ?? {};

      const missionWorkspace = devCoreWorkspace ?? {
        read: (path: string) => linuxVm.readWorkspaceFile(path),
        write: async (path: string, content: string) => { await linuxVm.writeWorkspaceFile(path, content); }
      };

      // Chamadas de IA da missão com fallback de teto: alguns provedores
      // rejeitam max_tokens alto; reduzimos uma vez em vez de abortar.
      const generateMissionAi = async (
        prompt: string,
        missionOptions?: {
          role?: "plan" | "coder";
          systemPrompt?: string;
          maxTokens?: number;
          onToken?: (delta: string) => void;
        }
      ) => {
        const role = missionOptions?.role ?? "coder";
        const history = options.history.map(({ role: messageRole, content }) => ({ role: messageRole, content }));
        const call = (maxTokens?: number) => generateForRole(
          core ?? getAiCore(), settings, role, prompt,
          {
            history,
            signal: options.signal,
            maxTokens,
            systemPrompt: missionOptions?.systemPrompt,
            onToken: missionOptions?.onToken
          }
        );
        try {
          return await call(missionOptions?.maxTokens);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (missionOptions?.maxTokens && missionOptions.maxTokens > 4096 &&
              /max[_ ]?tokens|context length|too many tokens|token limit/i.test(message)) {
            return await call(4096);
          }
          throw error;
        }
      };

      // Pedido verde de jogo/app/site em HTML: construtor web direto (arquivo
      // único + continuação + reparo), bem mais rápido que o loop de terminal.
      const freshWebBuild = !repo && isFreshWebBuildRequest(goal);

      // Motor único de missão verificada: execução, assets, estática,
      // verificação real (Dev Core), revisão por IA e auto-correção.
      const verifiedOptions: VerifiedMissionOptions = {
        goal,
        maxRounds: 3,
        baseFiles: files ?? {},
        shouldStop: () => options.signal?.aborted === true,
        onThought: text => options.onProgress?.({ type: "thought", text }),
        runRound: async (currentGoal, round) => {
          const result = await runMission({
            goal: currentGoal,
            autonomy: loadAutonomy(),
            files: round === 0 && !devCoreTarget ? files : undefined,
            workspaceLayout: devCoreTarget ? "dev-core" : "vm",
            context: buildMissionContext({
              goal: currentGoal,
              files: contextFiles,
              maxChars: budgets.contextChars,
              extra: [
                formatLessons(lessonsForScope(loadLessons(), lessonScope)),
                formatRecipes(lessonsForScope(loadLessons(), lessonScope, 12)),
                formatExamples(retrieveSimilarExamples(goal, loadStudyDataset(), 3)),
                activeSkillContext(goal, loadSkills())
              ].filter(Boolean).join("\n\n")
            }),
            planMaxTokens: budgets.planMaxTokens,
            codeMaxTokens: budgets.codeMaxTokens,
            contextMaxChars: budgets.contextChars,
            outputMaxChars: budgets.outputChars,
            verifyEdit: devCoreWorkspace ? async () => {
              editCount++;
              if (editCount % 2 !== 0) return "";
              const checked = await verifyWorkspace(devCoreTarget, await devCoreWorkspace!.pullFiles());
              return checked.checks > 0 ? checked.text : "";
            } : undefined,
            shouldStop: () => options.signal?.aborted === true,
            lookupLesson: signature => findLessons(loadLessons(), signature, lessonScope).map(lesson => lesson.method),
            onLesson: lesson => {
              saveLessons(addLesson(loadLessons(), {
                scope: lessonScope,
                errorSignature: lesson.errorSignature,
                method: lesson.method,
                source: "chat"
              }));
            },
            workspace: missionWorkspace,
            onEvent: event => {
              options.onProgress?.(event);
              missionEvents.push(event);
            },
            ai: {
              generate: (prompt, missionOptions) => generateMissionAi(prompt, missionOptions)
            },
            terminal: devCoreTarget
              ? createRunnerTerminal(
                  new LocalAgentBridgeRunner(devCoreTarget, DEV_MISSION_POLICY, appFetch),
                  { cwd: ".", authorized: true }
                )
              : createVmMissionTerminal({
                  importRepo: async (owner, repoName) => {
                    const result = await importRepoToVm(owner, repoName, settings.githubToken);
                    return `Repositório ${owner}/${repoName} importado para /workspace (branch ${result.branch}, ${Object.keys(result.files).length} arquivos).`;
                  },
                  initialImported: preImported
                })
          });
          lastResult = result;
          return result;
        },
        collectFiles: async () => {
          const collected = new Map<string, VerifiedFile>();
          const addFile = (filePath: string, content: string) => {
            if (!filePath || content.length > 200_000) return;
            if (/(^|\/)(node_modules|\.git|dist|build|\.gradle|__pycache__|\.next|coverage)(\/|$)/.test(filePath)) return;
            if (/\.(apk|aab|jar|class|dex|png|jpe?g|gif|webp|ico|woff2?|ttf|otf|mp4|mp3|zip|tar|gz)$/i.test(filePath)) return;
            if (!collected.has(filePath)) {
              collected.set(filePath, { path: filePath, content, kind: fileKind(filePath) });
            }
          };

          // 1) Arquivos citados em passos de escrita/edição (prioridade).
          const stepPaths = filesFromMissionSteps(lastResult?.steps ?? []);

          // 2) Workspace inteiro no final: garante arquivos criados em rounds
          //    anteriores (ex.: game.js) que não foram tocados na última rodada.
          let pulled: Record<string, string> = {};
          try {
            pulled = devCoreWorkspace
              ? await devCoreWorkspace.pullFiles()
              : await linuxVm.pullFromVm();
          } catch {
            pulled = {};
          }

          for (const filePath of stepPaths) {
            if (pulled[filePath] !== undefined) {
              addFile(filePath, pulled[filePath]);
            } else {
              try {
                const content = devCoreWorkspace
                  ? await devCoreWorkspace.read(filePath)
                  : await linuxVm.readWorkspaceFile(filePath);
                addFile(filePath, content);
              } catch {
                // arquivo removido ou binário
              }
            }
          }

          // Snapshot do início: repositório importado OU estado pré-missão da VM.
          // Assim arquivos antigos de outras conversas (workspace persistente)
          // não viram entrega, mas tudo que a missão criou/alterou é coletado.
          const baseline = files ?? workspaceFiles;
          for (const [filePath, content] of Object.entries(pulled)) {
            if (collected.has(filePath)) continue;
            if (baseline[filePath] === content) continue;
            addFile(filePath, content);
            if (collected.size >= 40) break;
          }

          delivered = [...collected.values()].slice(0, 40);
          return delivered;
        },
        verify: devCoreWorkspace ? async () => {
          const checked = await verifyWorkspace(devCoreTarget, await devCoreWorkspace!.pullFiles());
          return { ok: checked.ok, text: checked.text, checks: checked.checks };
        } : undefined,
        review: async deliveredFiles => generateForRole(
          core ?? getAiCore(), settings, "reviewer", buildDeliveryReviewPrompt(deliveredFiles, 24000, goal),
          {
            history: [],
            systemPrompt: "Você é a NEXORA revisando uma entrega de código. Seja objetiva e não invente problemas."
          }
        )
      };

      let verified: VerifiedMissionResult;
      if (freshWebBuild) {
        try {
          verified = await runWebBuildMission({
            goal,
            workspace: missionWorkspace,
            shouldStop: () => options.signal?.aborted === true,
            onEvent: event => {
              // Tokens de código vão direto para o painel ao vivo da UI;
              // não entram no log compactado da missão.
              options.onProgress?.(event);
              if (event.type !== "code") missionEvents.push(event);
            },
            ai: { generate: (prompt, missionOptions) => generateMissionAi(prompt, missionOptions) }
          });
          delivered = verified.files;
        } catch (directError) {
          const message = directError instanceof Error ? directError.message : String(directError);
          lines.push(`[build direto] falha (${message}); executando missão completa no terminal.`);
          verified = await runVerifiedMission(verifiedOptions);
        }
      } else {
        verified = await runVerifiedMission(verifiedOptions);
      }

      const result = verified.result;

      // Toda missão verificada vira experiência: receita reutilizável e registro
      // no dataset (com evidência e verificação), alimentando o treino futuro.
      try {
        if (verified.ok) {
          saveLessons(promoteRecipe(loadLessons(), {
            scope: lessonScope,
            goal,
            summary: result.summary,
            files: delivered.map(file => file.path),
            verification: verified.verification
          }));
        }
        const evidence = result.steps
          .map(step => `$ ${step.command}\n${step.output || step.error || ""}`)
          .join("\n\n")
          .slice(0, 2000);
        const record = {
          at: Date.now(),
          index: 0,
          file: delivered[0]?.path ?? "workspace",
          task: goal.slice(0, 300),
          ok: verified.ok,
          summary: verified.summary.slice(0, 400),
          steps: result.steps.length,
          evidence,
          verification: verified.verification.slice(0, 2000)
        };
        saveStudyDataset(mergeDataset(loadStudyDataset(), [record]));
      } catch {
        // Memória local cheia não derruba a entrega.
      }

      // Log compacto: erros sempre, comandos resumidos (sem despejar toda a saída).
      const log = compactMissionLog(missionEvents);
      lines.push(`[terminal] ${verified.ok ? "Missão concluída" : "Missão encerrada com pendências"}: ${verified.summary}`);
      if (verified.verification) lines.push(`[verificação] ${verified.verification.slice(0, 400)}`);
      for (const error of log.errors) lines.push(`[erro] ${error}`);
      for (const command of log.commands.slice(-15)) lines.push(`$ ${command}`);

      return {
        text: lines.join("\n"),
        sources: [], failures: [], files: delivered,
        verification: verified.verification,
        verified: verified.ok,
        kind: "answer"
      };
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

  const researchQuery = parseResearchCommand(message);
  let research: WebResearchOutcome | null = null;
  if (researchQuery) {
    research = await runWebResearch(researchQuery, {
      provider: options.searchProvider,
      searxngUrl: options.searxngUrl,
      fetcher: options.fetcher,
      limit: 6
    });
    if (!research.ok || research.results.length === 0) {
      return {
        text: `Não consegui concluir a pesquisa por "${researchQuery}": ${research.error ?? "nenhum resultado encontrado."}`,
        sources: [],
        failures: research.failures,
        kind: "answer"
      };
    }
    for (const result of research.results) {
      if (!sources.includes(result.url)) sources.push(result.url);
    }
    for (const failure of research.failures) {
      if (!failures.includes(failure)) failures.push(failure);
    }
  }

  let prompt = message;
  const attachments = (options.attachments ?? []).filter(item => item.content.trim());
  if (attachments.length > 0) {
    prompt += "\n\nArquivos anexados pelo usuário:\n\n" +
      attachments.map(item => `--- ${item.name} ---\n${item.content}`).join("\n\n");
  }
  const turnImages = (options.images ?? []).filter(item => item.dataUrl);
  if (turnImages.length > 0) {
    prompt += `\n\n[O usuário anexou ${turnImages.length} imagem(ns): ${turnImages.map(item => item.name).join(", ")}. `
      + "Analise as imagens anexadas quando o seu modelo tiver visão; se você não conseguir ver imagens, diga isso com todas as letras em vez de descrever algo que não viu.]";
  }
  if (pageBlocks.length > 0) {
    prompt += `\n\nConteúdo das páginas consultadas (use somente isto como fonte):\n\n${pageBlocks.join("\n\n")}`;
  }
  if (research) {
    prompt += `\n\n${buildResearchPrompt(research.query, research)}`;
  }
  if (failures.length > 0) {
    prompt += `\n\nO app NÃO conseguiu abrir estes endereços, então você não tem o conteúdo deles: ${failures.join("; ")}. Diga isso ao usuário e não descreva o conteúdo.`;
  }

  const text = await generateForRole(
    core ?? getAiCore(), loadAiSettings(), "chat", prompt,
    {
      history: options.history.map(({ role, content }) => ({ role, content })),
      signal: options.signal,
      images: turnImages.length > 0 ? turnImages : undefined,
      maxTokens: options.maxTokens,
      systemPrompt: buildChatSystemPrompt(message, loadFacts(options.store), activeSkillContext(message, loadSkills())),
      onEvent: options.onEngineEvent,
      onToken: options.onToken,
      requestPermission: options.requestPermission
    }
  );

  return { text: normalizeAssistantText(text), sources, failures, kind: "answer" };
}


/** System prompt do chat: persona + fatos do chat + perfil (memória automática). */
export function buildChatSystemPrompt(message: string, facts: readonly string[], skills = ""): string {
  const base = buildSystemPrompt(facts, skills);
  const profile = new StorageService().loadProfile();
  const profilePrompt = buildProfileSystemPrompt(profile);
  return profilePrompt ? `${base}\n\n${profilePrompt}` : base;
}

/** Reexportado para compatibilidade com quem importa do chatService. */
export { resolveDevCoreUrl } from "../runtime/toolchainProbe.ts";
