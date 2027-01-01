import type { AutonomyConfig } from "./autonomy.ts";
import { applyDiff, applyEdit, isSafeRepoPath, parseMissionActions, truncationRecoveryHint, type MissionAction } from "./missionActions.ts";
import { errorSignature } from "./lessons.ts";
import { compressToolOutput } from "./outputCompressor.ts";
import { webProjectIssueLines } from "../devintelligence/webProjectChecks.ts";

/**
 * NEXORA MISSIONS — a NEXORA agindo como o programador.
 *
 * Uma missão recebe um objetivo (ex.: "crie um jogo da velha no repositório X"),
 * abre o terminal, executa comandos de verdade, lê a saída e continua até concluir
 * ou atingir o limite de passos. Nunca simula resultado: cada passo tem a saída real.
 */

export interface MissionTerminal {
  /** Executa um comando no terminal e devolve a saída real. */
  run(command: string, options?: { timeoutMs?: number }): Promise<string>;
  /** Copia arquivos para o workspace do terminal. */
  pushFiles?(files: Record<string, string>): Promise<void>;
  /** Lê os arquivos do workspace do terminal. */
  readFiles?(): Promise<Record<string, string>>;
}

export interface MissionAi {
  generate(prompt: string, options?: {
    systemPrompt?: string;
    maxTokens?: number;
    role?: "plan" | "coder";
  }): Promise<string>;
}

export interface MissionRepo {
  owner: string;
  repo: string;
  branch?: string;
}

export interface MissionEvent {
  type: "plan" | "thought" | "command" | "output" | "error" | "done" | "code";
  text: string;
  step?: number;
  /** Eventos type === "code": arquivo cujo código está sendo transmitido. */
  file?: string;
  /** Eventos type === "code": true indica início/troca de arquivo (text pode ser vazio). */
  reset?: boolean;
}

export interface MissionResume {
  steps: MissionStep[];
  lastOutput: string;
  plan?: string;
}

export interface MissionCheckpoint {
  steps: MissionStep[];
  lastOutput: string;
  plan: string;
}

export interface MissionFileWorkspace {
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  list?(): string[];
}

export interface MissionOptions {
  goal: string;
  ai: MissionAi;
  terminal: MissionTerminal;
  autonomy: AutonomyConfig;
  repo?: MissionRepo | null;
  /** Arquivos já disponíveis no workspace (ex.: repositório importado). */
  files?: Record<string, string>;
  /** Contexto extra para a IA (árvore do repositório, memória do projeto...). */
  context?: string;
  /** Gera um plano antes de executar (padrão: ligado). */
  plan?: boolean;
  /** Continua uma missão anterior a partir do checkpoint. */
  resume?: MissionResume;
  /** Recebe o estado depois de cada passo (para retomada exata). */
  checkpoint?: (state: MissionCheckpoint) => void;
  /** Layout do workspace: `/workspace` na VM embutida ou caminhos relativos no Dev Core. */
  workspaceLayout?: "vm" | "dev-core";
  /** Verificação rápida após edições (ex.: testes via Dev Core), devolvendo saída real. */
  verifyEdit?: (changedPath: string) => Promise<string>;
  /** Orçamentos configuráveis (padrão: plano 800, código 4096, contexto 24k, saída 12k). */
  planMaxTokens?: number;
  codeMaxTokens?: number;
  contextMaxChars?: number;
  outputMaxChars?: number;
  /** Portão de aprovação por comando (modo Pair). Sem ele, executa direto. */
  approveCommand?: (command: string) => Promise<boolean>;
  /** Ferramentas de arquivo (write/edit/read) além do shell. */
  workspace?: MissionFileWorkspace;
  /** Busca métodos que já resolveram uma assinatura de erro. */
  lookupLesson?: (signature: string) => string[];
  /** Chamado quando um erro é resolvido por um passo seguinte. */
  onLesson?: (lesson: { errorSignature: string; method: string; evidence: string }) => void;
  onEvent?: (event: MissionEvent) => void;
  /** Retorna `true` para interromper a missão entre passos. */
  shouldStop?: () => boolean;
  maxSteps?: number;
}

export interface MissionStep {
  step: number;
  command: string;
  output: string;
  error?: string;
}

export interface MissionResult {
  ok: boolean;
  goal: string;
  steps: MissionStep[];
  summary: string;
}

/** Comandos que nem a autonomia total permite: dano ao aparelho/VM. */
const BLOCKED_PATTERNS: RegExp[] = [
  /rm\s+-[a-z]*r[a-z]*f?\s+\/(\s|$)/i,
  /rm\s+-[a-z]*f[a-z]*r?\s+\/(\s|$)/i,
  /\bmkfs(\.\w+)?\b/i,
  /\bdd\s+if=/i,
  />\s*\/dev\/(sd|mmc|nvme)/i,
  /\bshutdown\b|\breboot\b|\bpoweroff\b|\bhalt\b/i,
  /:\(\)\s*\{/,
  /\bchmod\s+(-R\s+)?777\s+\/(\s|$)/i,
  /\b(curl|wget)\b[^|\n]*\|\s*(sh|bash)\b/i
];

/** Remove `<...>` em volta de URLs e artefatos de ferramentas do OpenCode. */
export function normalizeMissionCommand(command: string): string {
  return command
    .replace(/<\s*(https?:\/\/[^>\s]+)\s*>/g, "$1")
    .replace(/<\/?DSML[^>]*>/gi, "")
    .replace(/^\s*\$\s*/, "")
    .trim();
}

/** Comandos interativos/heredoc que travariam o terminal serial. */
export function unsupportedCommandReason(command: string): string | null {
  if (/<\/?DSML/i.test(command)) {
    return "Artefato de ferramenta do agente na resposta; envie apenas o comando.";
  }
  if (/<<-?\s*['"]?[A-Za-z_][\w]*/.test(command)) {
    return "Heredoc (<<EOF) não é suportado no terminal serial. Escreva arquivos com printf 'conteúdo' > caminho ou use sed.";
  }
  if (/^\s*(vi|vim|nano|emacs|less|more|top|htop|watch|man)\b/.test(command)) {
    return "Programa interativo não é suportado. Use comandos não interativos.";
  }
  return null;
}

export interface GitCloneCommand {
  owner: string;
  repo: string;
  url: string;
}

/** Detecta `git clone` de um repositório GitHub (que a VM não consegue clonar sozinha). */
export function parseGitCloneCommand(command: string): GitCloneCommand | null {
  const match = command.match(
    /^git\s+clone\s+(?:[^\s]+\s+)*(?:https?:\/\/github\.com\/|git@github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\s|$)/i
  );
  if (!match) return null;
  const clean = (value: string) => value.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "").trim();
  const owner = clean(match[1]);
  const repo = clean(match[2]);
  if (!owner || !repo) return null;
  return { owner, repo, url: `https://github.com/${owner}/${repo}` };
}

function describeAction(action: MissionAction): string {
  switch (action.tool) {
    case "run": return `run ${action.command}`;
    case "write": return `write ${action.path} (${action.content.length} chars)`;
    case "append": return `append ${action.path} (+${action.content.length} chars)`;
    case "edit": return `edit ${action.path}`;
    case "patch": return `patch ${action.path} (${action.hunks.length} hunk(s))`;
    case "read": return `read ${action.path}`;
    case "done": return "done";
    case "blocked": return "blocked";
  }
}

export function isBlockedCommand(command: string): string | null {
  const clean = command.trim();
  if (!clean) return "Comando vazio.";
  const denied = BLOCKED_PATTERNS.find(pattern => pattern.test(clean));
  return denied ? `Comando bloqueado por segurança: ${clean.slice(0, 120)}` : null;
}

/** Extrai o primeiro comando de shell da resposta da IA. */
export function parseMissionCommand(text: string): { kind: "command" | "done" | "final"; value: string } | null {
  const clean = text
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/```/g, "")
    .trim();
  if (!clean) return null;

  const finalMatch = clean.match(/^FINAL:\s*([\s\S]+)$/i);
  if (finalMatch) return { kind: "final", value: finalMatch[1].trim() };

  if (/^DONE\.?$/i.test(clean)) return { kind: "done", value: "" };

  const firstLine = clean.split("\n").map(line => line.trim()).find(line => line.length > 0) ?? "";
  const withoutPrompt = firstLine.replace(/^\$\s*/, "").replace(/^`+|`+$/g, "").trim();
  if (!withoutPrompt) return null;
  if (/^DONE\.?$/i.test(withoutPrompt)) return { kind: "done", value: "" };
  return { kind: "command", value: withoutPrompt };
}

async function quickWorkspaceSanity(workspace: NonNullable<MissionOptions["workspace"]>): Promise<string> {
  try {
    if (!workspace.list) return "";
    const listed = await Promise.resolve(workspace.list());
    const files = listed.filter(p => !p.startsWith(".git/"));
    if (files.length === 0) return "Não dá para concluir: nenhum arquivo foi criado no workspace.";
    const suspicious: string[] = [];
    const collected: Record<string, string> = {};
    for (const path of files.slice(0, 40)) {
      if (!/\.(html?|css|js|mjs|cjs|ts|tsx|json)$/i.test(path)) continue;
      let content = "";
      try { content = await workspace.read(path); } catch { continue; }
      collected[path] = content;
      const text = content.trim();
      if (!text) { suspicious.push(`${path}: arquivo vazio`); continue; }
      if (/^["'`]?[A-Za-z0-9_.\-/ ]+\.(css|html|js|ts|json)["'`]?:/i.test(text)) {
        suspicious.push(`${path}: conteúdo corrompido (prefixo de nome de arquivo)`); continue;
      }
      if (/\.(js|mjs|cjs|jsx|ts|tsx)$/i.test(path)) {
        const looksCss = /(^|\n)\s*(body|html|:root|\*|canvas|button|#\w+|\.[\w-]+)\s*\{/.test(text)
          && /(margin|padding|color|background|font-family|display\s*:|position\s*:)/i.test(text)
          && !/(function\b|const\b|let\b|var\b|import\b|export\b|class\b|=>|document\.|window\.|addEventListener|console\.)/.test(text);
        if (looksCss) suspicious.push(`${path}: parece CSS dentro de arquivo JS`);
        const looksHtml = /^\s*<!doctype html|^\s*<html\b|^\s*<head\b|^\s*<body\b/i.test(text);
        if (looksHtml) suspicious.push(`${path}: parece HTML dentro de arquivo JS`);
      }
      if (/\.html?$/i.test(path)) {
        if (!/<html|<!doctype|<body|<head/i.test(text)) suspicious.push(`${path}: HTML inválido/incompleto`);
      }
    }
    // Gate web determinístico: sintaxe JS e arquivos referenciados que faltam.
    for (const issue of webProjectIssueLines(collected, 4)) suspicious.push(issue);
    return suspicious.length ? `Antes de concluir, corrija: ${suspicious.slice(0, 6).join("; ")}` : "";
  } catch {
    return "";
  }
}

const FILE_TOOLS_PROMPT = [
  "Você também tem ferramentas de arquivo e pode responder com JSON em vez de shell:",
  '{"tool":"write","path":"src/a.ts","content":"arquivo completo"},',
  '{"tool":"append","path":"src/a.ts","content":"continuação do arquivo"},',
  '{"tool":"edit","path":"src/a.ts","search":"trecho único","replace":"novo"},',
  '{"tool":"patch","path":"src/a.ts","hunks":[{"search":"trecho único","replace":"novo"}]},',
  '{"tool":"read","path":"src/a.ts"},',
  '{"tool":"run","command":"ls"},',
  '{"tool":"done","summary":"..."}.',
  "Para criar arquivos novos use write. Se o arquivo for grande e a resposta puder cortar, escreva a primeira parte com write e complete com várias ações append (cada uma continua exatamente do final, sem repetir).",
  "Para alterar arquivos existentes use patch (vários hunks) ou edit,",
  "ou blocos <<<<<<< SEARCH / ======= / >>>>>>> REPLACE dentro de write - nunca reescreva um arquivo grande só para mudar uma parte.",
  "Use run para comandos."
].join(" ");

const MISSION_SYSTEM_PROMPT = [
  "Você é a NEXORA, engenheira de software sênior, operando um terminal Linux real (BusyBox) como programadora autônoma.",
  "Você recebe um objetivo e a saída do último comando e responde com UM único próximo passo.",
  "Responda SEMPRE em um destes formatos, sem markdown:",
  "- um único comando shell (ex.: ls /workspace)",
  "- DONE (quando o objetivo foi concluído)",
  "- FINAL: resumo curto do que foi feito (quando concluir e quiser explicar)",
  "O projeto fica em /workspace. Prefira comandos compatíveis com BusyBox.",
  "Quando um repositório é importado, os arquivos ficam direto em /workspace (não existe subpasta com o nome do repositório).",
  "git clone de repositório GitHub é interceptado pelo app: os arquivos aparecem em /workspace automaticamente.",
  "O git NÃO existe nesta VM: nunca rode git --version, git status, git commit. Para trazer um repositório use git clone <url> (o app intercepta) ou trabalhe com os arquivos já em /workspace.",
  "Não há rede nem gerenciador de pacotes: não tente npm install, pip, apt, curl ou wget. Use o que já existe.",
  "Escreva código COMPLETO e funcional: nada de placeholder, TODO, '...' ou versão pela metade. Se criar um projeto, crie TODOS os arquivos necessários.",
  "Depois de criar/editar arquivos, confira com ls/cat/sed -n e corrija erros. Só responda DONE quando o objetivo estiver realmente feito e conferido. Se algo impede, tente outro caminho; se for impossível, responda FINAL: bloqueado - motivo.",
  "Pedidos grandes (ex.: clone de jogo famoso): entregue uma versão jogável e completa dentro de um escopo honesto, com todos os arquivos necessários, e diga no resumo o que ficou de fora.",
  "NUNCA responda blocked apenas porque o pedido é grande ou ambicioso: isso não é impedimento técnico. Entregue a melhor versão jogável possível.",
  "Adapte as mecânicas ao gênero pedido, sem inventar sistemas de outros gêneros:",
  "ex.: 'FPS estilo CS2' → menu, WASD, mira/tiro, inimigos, pontuação;",
  "'Minecraft' → grade de blocos, mineração/colocação, inventário, gravidade (SEM arma a menos que seja pedido);",
  "'puzzle' → regras, jogadas válidas, vitória/derrota. Tudo em HTML/CSS/JS puro.",
  "'xadrez/damas/jogo da velha' → implemente TODAS as regras (movimento de cada peça, turno, capturas, xeque/xeque-mate/empate, reinício); não basta mover a peça clicada para qualquer casa.",
  "Para jogo/site/app verde (workspace sem package.json/projeto existente), prefira UM ÚNICO index.html com CSS e JavaScript inline: é mais rápido e não corre risco de arquivo referenciado faltando. Só separe em arquivos (styles.css, game.js) quando o projeto já tiver estrutura ou quando o arquivo ficar grande demais — e nesse caso crie TODOS antes de dar DONE.",
  "Se um arquivo referencia outros (index.html chama styles.css e game.js), TODOS precisam ser criados.",
  "Um jogo só está pronto quando tem: tela de início, controles, objetivo, inimigos/obstáculos, pontuação, fim de jogo e reinício, com o CSS aplicado.",
  "Evite depender de CDN externo: prefira HTML/CSS/JS puro que funcione offline no preview do app.",
  "NUNCA use heredoc (<<EOF) nem editores interativos (vi, nano, less): eles travam o terminal.",
  "Para criar/editar arquivos use uma linha só, por exemplo: printf '%s\\n' 'linha 1' 'linha 2' > arquivo.ts",
  "Para várias linhas: printf '%s\\n' 'a' 'b' 'c' > arquivo.txt",
  "Para editar: sed -i 's/antigo/novo/g' arquivo.txt",
  "Nunca use sudo. Nunca apague a raiz. Edite arquivos específicos, não o sistema.",
  "Se um comando falhar: 1) leia o erro real, 2) identifique a causa (sintaxe/import/caminho/dependência/lógica), 3) aplique correção mínima, 4) rode de novo para confirmar. Não repita o mesmo comando com erro.",
  "Antes de concluir, faça uma auto-revisão rápida: arquivos criados, referências corretas, sem placeholder/TODO, e teste/verificação executada quando existir."
].join(" ");

/** Mesmo contrato, mas para o Dev Core (Node/Ubuntu real, caminhos relativos à raiz). */
const DEV_CORE_SYSTEM_PROMPT = [
  "Você é a NEXORA, engenheira de software sênior, operando um ambiente de desenvolvimento real (Dev Core) como programadora autônoma.",
  "Você recebe um objetivo e a saída do último comando e responde com UM único próximo passo.",
  "Responda SEMPRE em um destes formatos, sem markdown:",
  "- um único comando shell (ex.: ls)",
  "- DONE (quando o objetivo foi concluído)",
  "- FINAL: resumo curto do que foi feito (quando concluir e quiser explicar)",
  "Os arquivos do projeto ficam na RAIZ DO WORKSPACE: use caminhos RELATIVOS (index.html, src/a.ts).",
  "NUNCA use /workspace nem caminhos absolutos: eles não existem aqui e serão rejeitados.",
  "Não use encadeamento com ';' ou '|' nem redirecionamento para /dev: um comando por vez.",
  "Toolchain real disponível: node, npm, python3, git, testes e compiladores.",
  "Escreva código COMPLETO e funcional: nada de placeholder, TODO, '...' ou versão pela metade. Se criar um projeto, crie TODOS os arquivos necessários.",
  "Depois de criar/editar arquivos, confira com ls/cat/sed -n e corrija erros. Só responda DONE quando o objetivo estiver realmente feito e conferido. Se algo impede, tente outro caminho; se for impossível, responda FINAL: bloqueado - motivo.",
  "Pedidos grandes (ex.: clone de jogo famoso): entregue uma versão jogável e completa dentro de um escopo honesto, com todos os arquivos necessários, e diga no resumo o que ficou de fora.",
  "NUNCA responda blocked apenas porque o pedido é grande ou ambicioso: isso não é impedimento técnico. Entregue a melhor versão jogável possível.",
  "Adapte as mecânicas ao gênero pedido, sem inventar sistemas de outros gêneros:",
  "ex.: 'FPS estilo CS2' → menu, WASD, mira/tiro, inimigos, pontuação;",
  "'Minecraft' → grade de blocos, mineração/colocação, inventário, gravidade (SEM arma a menos que seja pedido);",
  "'plataforma' → gravidade, salto, plataformas, moedas e pontuação.",
  "'xadrez/damas/jogo da velha' → implemente TODAS as regras (movimento de cada peça, turno, capturas, xeque/xeque-mate/empate, reinício); não basta mover a peça clicada para qualquer casa.",
  "Para jogo/site/app verde (workspace sem package.json/projeto existente), prefira UM ÚNICO index.html com CSS e JavaScript inline: é mais rápido e não corre risco de arquivo referenciado faltando. Só separe em arquivos (styles.css, game.js) quando o projeto já tiver estrutura ou quando o arquivo ficar grande demais — e nesse caso crie TODOS antes de dar DONE.",
  "Se um arquivo referencia outros (index.html chama styles.css e game.js), TODOS precisam ser criados.",
  "Um jogo só está pronto quando tem: tela de início, controles, objetivo, inimigos/obstáculos, pontuação, fim de jogo e reinício, com o CSS aplicado.",
  "Evite depender de CDN externo: prefira HTML/CSS/JS puro que funcione offline no preview do app.",
  "NUNCA use heredoc (<<EOF) nem editores interativos (vi, nano, less): eles travam o terminal.",
  "Para criar/editar arquivos prefira as ferramentas JSON (write/patch/edit) ou printf em uma linha.",
  "Nunca use sudo. Nunca apague a raiz. Edite arquivos específicos, não o sistema.",
  "Se um comando falhar: 1) leia o erro real, 2) identifique a causa (sintaxe/import/caminho/dependência/lógica), 3) aplique correção mínima, 4) rode de novo para confirmar. Não repita o mesmo comando com erro.",
  "Antes de concluir, faça uma auto-revisão rápida: arquivos criados, referências corretas, sem placeholder/TODO, e teste/verificação executada quando existir."
].join(" ");

/** Comandos relacionados: mesmo prefixo ou mesmos arquivos citados. */
export function commandsRelated(a: string, b: string): boolean {
  const prefix = (value: string) => value.trim().toLowerCase().split(/\s+/).slice(0, 2).join(" ");
  if (prefix(a) && prefix(a) === prefix(b)) return true;
  const files = (value: string): string[] => value.match(/[\w./-]+\.\w{1,6}/g) ?? [];
  const filesA = files(a);
  const filesB = files(b);
  return filesA.some(file => filesB.includes(file));
}

/** Um erro só deixa de valer se um passo seguinte relacionado deu certo. */
export function hasUnresolvedErrors(steps: readonly MissionStep[]): boolean {
  return steps.some((step, index) => {
    if (!step.error) return false;
    return !steps.slice(index + 1).some(next =>
      !next.error && commandsRelated(step.command, next.command)
    );
  });
}

export async function runMission(options: MissionOptions): Promise<MissionResult> {
  const goal = options.goal.trim();
  const steps: MissionStep[] = [...(options.resume?.steps ?? [])];
  const emit = (event: MissionEvent) => { try { options.onEvent?.(event); } catch { /* noop */ } };

  if (!goal) {
    return { ok: false, goal, steps, summary: "Objetivo vazio." };
  }

  if (options.files && options.terminal.pushFiles) {
    try {
      await options.terminal.pushFiles(options.files);
      emit({ type: "thought", text: `${Object.keys(options.files).length} arquivo(s) enviados ao workspace.` });
    } catch (error) {
      emit({ type: "error", text: error instanceof Error ? error.message : String(error) });
    }
  }

  // Plano curto antes da execução: dá direção e ajuda na retomada.
  let plan = options.resume?.plan ?? "";
  if (!plan && options.plan !== false) {
    try {
      const context = (options.context ?? "").slice(0, options.contextMaxChars ?? 24000);
      const answer = await options.ai.generate(
        `Objetivo: ${goal}${context ? `\n\nContexto do projeto:\n${context}` : ""}\n\nMonte um plano curto de execução (no máximo 5 passos, uma linha cada). Não execute nada.`,
        {
          systemPrompt: "Você é a NEXORA, engenheira de software sênior planejando uma tarefa. Dê um plano curto e prático (arquivos, passos, verificação), em português, sem markdown.",
          maxTokens: options.planMaxTokens ?? 800,
          role: "plan"
        }
      );
      plan = answer.trim().slice(0, 2000);
      if (plan) emit({ type: "plan", text: plan });
    } catch {
      // Plano é opcional: segue sem ele.
    }
  }

  const maxSteps = Math.max(1, Math.min(
    options.maxSteps ?? options.autonomy.maxSteps,
    options.autonomy.maxSteps,
    40
  ));

  let lastOutput = options.resume?.lastOutput ?? "";
  let finalText = "";
  let stopped = false;
  let lastFailure: { signature: string; command: string } | null = null;
  let gaveUp = false;
  const hints: string[] = [];

  const trackStep = (command: string, output: string, error?: string) => {
    if (error) {
      const signature = errorSignature(command, error);
      lastFailure = { signature, command };
      const methods = options.lookupLesson?.(signature) ?? [];
      for (const method of methods.slice(0, 2)) {
        hints.push(`Erro parecido (${signature}) já foi resolvido com: ${method}`);
      }
      return;
    }
    if (lastFailure && commandsRelated(lastFailure.command, command)) {
      options.onLesson?.({
        errorSignature: lastFailure.signature,
        method: command,
        evidence: `correção: ${command}\nresultado: ${output.slice(0, 300)}`
      });
      lastFailure = null;
    }
  };

  for (let index = 0; index < maxSteps; index++) {
    const step = steps.length + 1;
    if (options.shouldStop?.()) {
      stopped = true;
      emit({ type: "done", text: "Missão interrompida pelo usuário.", step });
      break;
    }

    const planBlock = plan ? `\n\nPlano:\n${plan}` : "";
    const contextBlock = options.context && step === 1
      ? `\n\nContexto do projeto:\n${options.context.slice(0, options.contextMaxChars ?? 24000)}`
      : "";
    const hintBlock = hints.length > 0
      ? `\n\nDicas de experiências anteriores:\n${hints.slice(-4).join("\n")}`
      : "";
    // O modelo não recebe o histórico da conversa do terminal; sem um resumo
    // dos passos recentes ele perde o fio de quais arquivos já criou.
    const recentSteps = steps.slice(-8);
    const historyBlock = recentSteps.length > 0
      ? "\n\nPassos recentes (não repita o que já foi feito):\n" +
        recentSteps.map(item => {
          const outcome = (item.error || item.output || "").replace(/\s+/g, " ").slice(0, 220);
          return `- ${item.command.slice(0, 160)} → ${outcome}`;
        }).join("\n")
      : "";
    const prompt = (lastOutput
      ? `Objetivo: ${goal}${planBlock}${historyBlock}\n\nSaída do último comando:\n${compressToolOutput(lastOutput, options.outputMaxChars ?? 12000)}\n\nQual é o próximo passo?`
      : `Objetivo: ${goal}${planBlock}${contextBlock}${historyBlock}\n\nArquivos do projeto ficam em /workspace. Qual é o primeiro passo?`) + hintBlock;

    let answer = "";
    try {
      answer = await options.ai.generate(prompt, {
        systemPrompt: `${options.workspaceLayout === "dev-core" ? DEV_CORE_SYSTEM_PROMPT : MISSION_SYSTEM_PROMPT}${options.workspace ? ` ${FILE_TOOLS_PROMPT}` : ""}`,
        maxTokens: options.codeMaxTokens ?? (options.workspace ? 4096 : 300),
        role: "coder"
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      emit({ type: "error", text: message });
      return { ok: false, goal, steps, summary: `A IA falhou no passo ${step}: ${message}` };
    }

    // Ferramentas estruturadas: se a resposta trouxer ações JSON, executa.
    const actionResult = parseMissionActions(answer);
    const invalidJson = actionResult.errors.some(error => !error.startsWith("Nenhuma ação JSON"));
    if (actionResult.actions.length === 0 && invalidJson) {
      const baseMessage = actionResult.errors.slice(0, 3).join(" ");
      const truncHint = truncationRecoveryHint(answer);
      const message = truncHint ? `${baseMessage}\n\n${truncHint}` : baseMessage;
      const step = steps.length + 1;
      steps.push({ step, command: "(formato inválido)", output: "", error: message });
      emit({ type: "error", text: message, step });
      lastOutput = message;
      options.checkpoint?.({ steps: [...steps], lastOutput, plan });
      continue;
    }
    if (actionResult.actions.length > 0) {
      let completed: string | null = null;
      for (const action of actionResult.actions) {
        if (action.tool === "done") {
            const sanity = options.workspace ? await quickWorkspaceSanity(options.workspace) : "";
            if (sanity) {
              const sstep = steps.length + 1;
              steps.push({ step: sstep, command: "done (bloqueado por verificação)", output: "", error: sanity });
              emit({ type: "error", text: sanity, step: sstep });
              lastOutput = sanity;
              options.checkpoint?.({ steps: [...steps], lastOutput, plan });
              break;
            }
            completed = action.summary || "Concluído.";
            break;
          }
        if (action.tool === "blocked") {
          gaveUp = true;
          emit({ type: "error", text: action.reason, step: steps.length + 1 });
          steps.push({ step: steps.length + 1, command: "blocked", output: "", error: action.reason });
          lastOutput = action.reason;
          break;
        }

        const step = steps.length + 1;
        const command = describeAction(action);
        let output = "";
        let error: string | undefined;

        if (options.approveCommand && !(await options.approveCommand(command))) {
          error = "Ação rejeitada pelo usuário.";
        } else if (action.tool === "run") {
          try {
            output = await options.terminal.run(action.command, { timeoutMs: 120000 });
            const exitMatch = output.match(/\[exit (\d+)\]\s*$/);
            if (exitMatch && exitMatch[1] !== "0") error = `Comando saiu com código ${exitMatch[1]}.`;
          } catch (err) {
            error = err instanceof Error ? err.message : String(err);
          }
        } else if (!options.workspace) {
          error = "Ferramentas de arquivo indisponíveis nesta missão.";
        } else if (!isSafeRepoPath(action.path)) {
          error = `Caminho inválido: ${action.path}`;
        } else {
          try {
            if (action.tool === "read") {
              output = (await options.workspace.read(action.path)).slice(0, 6000) || "(arquivo vazio)";
            } else if (action.tool === "write") {
              await options.workspace.write(action.path, action.content);
              output = `arquivo escrito (${action.content.length} chars).`;
            } else if (action.tool === "append") {
              const previous = await options.workspace.read(action.path).catch(() => "");
              await options.workspace.write(action.path, previous + action.content);
              output = `conteúdo anexado em ${action.path} (+${action.content.length} chars, total ${previous.length + action.content.length}).`;
            } else if (action.tool === "edit") {
              const before = await options.workspace.read(action.path);
              const edited = applyEdit(before, action.search, action.replace);
              if (!edited.ok) error = edited.error;
              else { await options.workspace.write(action.path, edited.content); output = "edição aplicada."; }
            } else if (action.tool === "patch") {
              const before = await options.workspace.read(action.path);
              const patched = applyDiff(before, action.hunks);
              if (!patched.ok) error = patched.error;
              else { await options.workspace.write(action.path, patched.content); output = `patch aplicado (${action.hunks.length} hunk(s)).`; }
            }
            if (!error && options.verifyEdit && (action.tool === "write" || action.tool === "append" || action.tool === "edit" || action.tool === "patch")) {
              try {
                const check = compressToolOutput(await options.verifyEdit(action.path), 3000);
                if (check.trim()) output += `\n\nVerificação após edição:\n${check}`;
              } catch {
                // verificação intermediária não derruba a missão
              }
            }
          } catch (err) {
            error = err instanceof Error ? err.message : String(err);
          }
        }

        steps.push({ step, command, output, error });
        emit({ type: "output", text: output || error || "(sem saída)", step });
        if (error) emit({ type: "error", text: error, step });
        lastOutput = output || error || "";
        trackStep(command, output, error);
        options.checkpoint?.({ steps: [...steps], lastOutput, plan });
      }

      if (completed !== null) {
        finalText = completed;
        emit({ type: "done", text: completed, step: steps.length + 1 });
        break;
      }
      continue;
    }

    const parsed = parseMissionCommand(answer);
    if (!parsed) {
      emit({ type: "error", text: "A IA não retornou um comando válido." });
      return { ok: false, goal, steps, summary: "A IA não retornou um comando válido." };
    }
    if (parsed.kind === "final") {
      finalText = parsed.value;
      if (/^bloquead/i.test(finalText)) gaveUp = true;
      if (!gaveUp) {
        const sanity = options.workspace ? await quickWorkspaceSanity(options.workspace) : "";
        if (sanity) {
          steps.push({ step, command: "final (bloqueado por verificação)", output: "", error: sanity });
          emit({ type: "error", text: sanity, step });
          lastOutput = sanity;
          options.checkpoint?.({ steps: [...steps], lastOutput, plan });
          continue;
        }
      }
      emit({ type: gaveUp ? "error" : "done", text: finalText, step });
      break;
    }
    if (parsed.kind === "done") {
      const sanity = options.workspace ? await quickWorkspaceSanity(options.workspace) : "";
      if (sanity) {
        steps.push({ step, command: "done (bloqueado por verificação)", output: "", error: sanity });
        emit({ type: "error", text: sanity, step });
        lastOutput = sanity;
        options.checkpoint?.({ steps: [...steps], lastOutput, plan });
        continue;
      }
      emit({ type: "done", text: "Objetivo concluído.", step });
      break;
    }

    const command = normalizeMissionCommand(parsed.value);
    const blocked = isBlockedCommand(command) ?? unsupportedCommandReason(command);
    if (blocked) {
      emit({ type: "error", text: blocked, step });
      steps.push({ step, command, output: "", error: blocked });
      lastOutput = blocked;
      options.checkpoint?.({ steps: [...steps], lastOutput, plan });
      continue;
    }

    if (options.approveCommand) {
      const allowed = await options.approveCommand(command);
      if (!allowed) {
        const rejected = "Comando rejeitado pelo usuário.";
        steps.push({ step, command, output: "", error: rejected });
        emit({ type: "error", text: rejected, step });
        lastOutput = rejected;
        options.checkpoint?.({ steps: [...steps], lastOutput, plan });
        continue;
      }
    }

    emit({ type: "command", text: command, step });
    let output = "";
    let error: string | undefined;
    try {
      output = await options.terminal.run(command, { timeoutMs: 120000 });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      output = `[erro] ${error}`;
    }

    // Saída do terminal pode trazer [exit N]; N != 0 conta como falha do passo.
    const exitMatch = !error ? output.match(/\[exit (\d+)\]\s*$/) : null;
    if (exitMatch && exitMatch[1] !== "0") {
      error = `Comando saiu com código ${exitMatch[1]}.`;
    }

    steps.push({ step, command, output, error });
    emit({ type: "output", text: output || "(sem saída)", step });
    if (error && !output.includes("[exit")) emit({ type: "error", text: error, step });
    lastOutput = output || error || "";
    trackStep(command, output, error);
    options.checkpoint?.({ steps: [...steps], lastOutput, plan });
  }

  const last = steps[steps.length - 1];
  const summary = finalText || (stopped ? "Interrompida pelo usuário." :
    last ? `Último passo: ${last.command} → ${(last.output || last.error || "").slice(0, 200)}` : "Nenhum passo executado.");

  return {
    // Erro no meio resolvido por um passo relacionado não invalida a missão;
    // erro não resolvido (mesmo que o último passo tenha passado) invalida.
    ok: !gaveUp && !hasUnresolvedErrors(steps),
    goal,
    steps,
    summary
  };
}
