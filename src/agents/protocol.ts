// Protocolo dos agentes com ferramentas (código, GitHub e pesquisa).
//
// Cada agente propõe UMA ferramenta por vez em JSON; o app mostra a proposta,
// espera a confirmação explícita do usuário e só então executa. Este módulo é
// puro (sem rede/DOM) para ser testável.

export type AgentKind = "code" | "github" | "research";

export const AGENT_KINDS: Array<{ id: AgentKind; label: string; description: string }> = [
  {
    id: "code",
    label: "Código",
    description: "Cria e lê arquivos no workspace do agente e executa comandos no terminal Linux embutido — cada ação com sua confirmação."
  },
  {
    id: "github",
    label: "GitHub",
    description: "Lista repositórios e arquivos, lê arquivos e salva alterações com commit real na branch — sempre com confirmação."
  },
  {
    id: "research",
    label: "Pesquisa",
    description: "Pesquisa na web pelo SearXNG configurado e lê páginas, devolvendo uma resposta com fontes."
  }
];

export interface AgentToolArgSpec {
  name: string;
  required: boolean;
  description: string;
}

export interface AgentToolDefinition {
  name: string;
  label: string;
  description: string;
  args: AgentToolArgSpec[];
  /** Ação que altera arquivos/commits ou executa comandos. */
  write: boolean;
  describe(args: Record<string, unknown>): string;
}

export interface AgentToolCall {
  tool: string;
  args: Record<string, unknown>;
  thought?: string;
}

export interface AgentToolResult {
  ok: boolean;
  summary: string;
  output?: string;
  sources?: string[];
}

export type AgentTranscriptRole = "user" | "assistant" | "tool_call" | "tool_result" | "system";

export interface AgentTranscriptEntry {
  id: string;
  role: AgentTranscriptRole;
  text: string;
  ok?: boolean;
  output?: string;
  tool?: string;
}

export type AgentAction =
  | { kind: "tool"; tool: string; args: Record<string, unknown>; thought?: string }
  | { kind: "final"; text: string }
  | { kind: "invalid"; raw: string };

export const MAX_AGENT_TOOL_CONTENT = 120_000;

function text(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value : "";
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export const AGENT_TOOL_DEFINITIONS: Record<AgentKind, AgentToolDefinition[]> = {
  code: [
    {
      name: "listar_arquivos",
      label: "Listar arquivos",
      description: "Lista os arquivos do workspace do agente com tamanho em caracteres.",
      args: [],
      write: false,
      describe: () => "Listar os arquivos do workspace do agente"
    },
    {
      name: "ler_arquivo",
      label: "Ler arquivo",
      description: "Lê o conteúdo de um arquivo do workspace do agente.",
      args: [{ name: "path", required: true, description: "caminho relativo, ex.: src/app.js" }],
      write: false,
      describe: args => `Ler o arquivo "${text(args, "path")}" do workspace do agente`
    },
    {
      name: "escrever_arquivo",
      label: "Escrever arquivo",
      description: "Cria ou substitui um arquivo de texto no workspace do agente (não apaga outros).",
      args: [
        { name: "path", required: true, description: "caminho relativo, ex.: src/app.js" },
        { name: "content", required: true, description: "conteúdo completo do arquivo" }
      ],
      write: true,
      describe: args =>
        `Escrever o arquivo "${text(args, "path")}" (${text(args, "content").length} caracteres) no workspace do agente`
    },
    {
      name: "executar_comando",
      label: "Executar comando",
      description: "Executa um comando não interativo no terminal Linux embutido, sincronizando o workspace do agente para /workspace. Evite comandos destrutivos.",
      args: [{ name: "comando", required: true, description: "comando de shell não interativo" }],
      write: true,
      describe: args => `Executar no terminal Linux embutido: ${clip(text(args, "comando"), 500)}`
    }
  ],
  github: [
    {
      name: "listar_repositorios",
      label: "Listar repositórios",
      description: "Lista os repositórios do usuário autenticado no GitHub (precisa do token em Configurações → IA).",
      args: [],
      write: false,
      describe: () => "Listar os repositórios do GitHub do usuário autenticado"
    },
    {
      name: "listar_arquivos",
      label: "Listar arquivos do repositório",
      description: "Lista os arquivos de uma branch de um repositório do GitHub.",
      args: [
        { name: "owner", required: true, description: "dono do repositório" },
        { name: "repo", required: true, description: "nome do repositório" },
        { name: "branch", required: false, description: "branch (padrão: a padrão do repositório)" }
      ],
      write: false,
      describe: args =>
        `Listar arquivos de ${text(args, "owner")}/${text(args, "repo")}${text(args, "branch") ? `@${text(args, "branch")}` : ""}`
    },
    {
      name: "ler_arquivo",
      label: "Ler arquivo do GitHub",
      description: "Lê o conteúdo de um arquivo de um repositório do GitHub.",
      args: [
        { name: "owner", required: true, description: "dono do repositório" },
        { name: "repo", required: true, description: "nome do repositório" },
        { name: "path", required: true, description: "caminho do arquivo no repositório" },
        { name: "branch", required: false, description: "branch (padrão: a padrão do repositório)" }
      ],
      write: false,
      describe: args =>
        `Ler ${text(args, "owner")}/${text(args, "repo")}${text(args, "branch") ? `@${text(args, "branch")}` : ""}: ${text(args, "path")}`
    },
    {
      name: "salvar_arquivo",
      label: "Salvar arquivo no GitHub",
      description: "Cria ou atualiza um arquivo em uma branch do GitHub com um commit real. Só executa após a confirmação; recusa conteúdos que pareçam segredos.",
      args: [
        { name: "owner", required: true, description: "dono do repositório" },
        { name: "repo", required: true, description: "nome do repositório" },
        { name: "branch", required: true, description: "branch de destino" },
        { name: "path", required: true, description: "caminho do arquivo no repositório" },
        { name: "content", required: true, description: "conteúdo completo do arquivo" },
        { name: "message", required: true, description: "mensagem do commit" }
      ],
      write: true,
      describe: args =>
        `Salvar ${text(args, "owner")}/${text(args, "repo")}@${text(args, "branch")}: ${text(args, "path")} — commit "${clip(text(args, "message"), 120)}" (${text(args, "content").length} caracteres)`
    }
  ],
  research: [
    {
      name: "pesquisar_web",
      label: "Pesquisar na web",
      description: "Pesquisa na web pelo SearXNG configurado na aba Pesquisa e devolve títulos, links e trechos.",
      args: [{ name: "consulta", required: true, description: "termos ou pergunta de busca" }],
      write: false,
      describe: args => `Pesquisar na web: "${clip(text(args, "consulta"), 300)}"`
    },
    {
      name: "ler_pagina",
      label: "Ler página",
      description: "Baixa uma página http(s) e devolve o texto legível (sem scripts).",
      args: [{ name: "url", required: true, description: "endereço http:// ou https://" }],
      write: false,
      describe: args => `Ler a página ${clip(text(args, "url"), 300)}`
    }
  ]
};

export function findAgentTool(kind: AgentKind, name: string): AgentToolDefinition | undefined {
  return AGENT_TOOL_DEFINITIONS[kind].find(tool => tool.name === name);
}

export function describeToolCall(kind: AgentKind, call: Pick<AgentToolCall, "tool" | "args">): string {
  const definition = findAgentTool(kind, call.tool);
  if (!definition) return `${call.tool}(${JSON.stringify(call.args)})`;
  try { return definition.describe(call.args); } catch { return `${call.tool}(${JSON.stringify(call.args)})`; }
}

/** Valida e normaliza a chamada antes de mostrar o cartão de confirmação. */
export function validateAgentToolCall(
  kind: AgentKind,
  input: { tool: string; args?: unknown; thought?: unknown }
): { ok: true; call: AgentToolCall } | { ok: false; error: string } {
  const toolName = typeof input.tool === "string" ? input.tool.trim() : "";
  const definition = findAgentTool(kind, toolName);
  if (!definition) {
    const names = AGENT_TOOL_DEFINITIONS[kind].map(tool => tool.name).join(", ");
    return { ok: false, error: `Ferramenta "${toolName || "(vazia)"}" não existe para o agente ${kind}. Use: ${names}.` };
  }
  if (input.args !== undefined && (typeof input.args !== "object" || input.args === null || Array.isArray(input.args))) {
    return { ok: false, error: `Os "args" de ${definition.name} devem ser um objeto JSON.` };
  }
  const rawArgs = (input.args ?? {}) as Record<string, unknown>;
  const args: Record<string, unknown> = {};
  for (const spec of definition.args) {
    const value = rawArgs[spec.name];
    if (value === undefined || value === null) {
      if (spec.required) return { ok: false, error: `Argumento obrigatório ausente em ${definition.name}: "${spec.name}".` };
      continue;
    }
    if (typeof value !== "string") {
      return { ok: false, error: `O argumento "${spec.name}" de ${definition.name} deve ser texto.` };
    }
    if (spec.name === "content") {
      if (value.length > MAX_AGENT_TOOL_CONTENT) {
        return { ok: false, error: `Conteúdo grande demais em ${definition.name} (máximo ${MAX_AGENT_TOOL_CONTENT} caracteres).` };
      }
      args[spec.name] = value;
      continue;
    }
    const clean = value.trim();
    if (!clean) {
      if (spec.required) return { ok: false, error: `Argumento obrigatório vazio em ${definition.name}: "${spec.name}".` };
      continue;
    }
    args[spec.name] = clean;
  }
  const thought = typeof input.thought === "string" && input.thought.trim()
    ? input.thought.trim().slice(0, 600)
    : undefined;
  return { ok: true, call: { tool: definition.name, args, ...(thought ? { thought } : {}) } };
}

/** Lê a resposta do modelo (JSON, tolerando cercas ``` e texto ao redor). */
export function parseAgentAction(raw: string): AgentAction {
  const original = typeof raw === "string" ? raw : "";
  let body = original.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  let parsed: unknown = null;
  if (body.startsWith("{")) {
    try { parsed = JSON.parse(body); } catch { parsed = null; }
  }
  if (parsed === null) {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try { parsed = JSON.parse(body.slice(start, end + 1)); } catch { parsed = null; }
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { kind: "invalid", raw: original };
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.final === "string" && record.final.trim().length > 0) {
    return { kind: "final", text: record.final.trim() };
  }
  if (typeof record.tool === "string" && record.tool.trim().length > 0) {
    return {
      kind: "tool",
      tool: record.tool.trim(),
      args: record.args && typeof record.args === "object" && !Array.isArray(record.args)
        ? record.args as Record<string, unknown>
        : {},
      ...(typeof record.thought === "string" && record.thought.trim() ? { thought: record.thought.trim().slice(0, 600) } : {})
    };
  }
  return { kind: "invalid", raw: original };
}

const AGENT_ROLE_PROMPTS: Record<AgentKind, string> = {
  code:
    "Você é o agente de CÓDIGO da NEXORA. Trabalhe no workspace local do agente (ferramentas de arquivo) " +
    "e no terminal Linux embutido (executar_comando). Ao executar um comando, o workspace do agente é sincronizado " +
    "para /workspace antes e os arquivos de texto são sincronizados de volta depois. Crie arquivos completos, " +
    "verifique com comandos quando fizer sentido e seja econômico nos passos. Nunca rode comandos destrutivos " +
    "fora de /workspace (ex.: apagar a raiz ou dados do sistema).",
  github:
    "Você é o agente de GITHUB da NEXORA. As ferramentas usam a API real do GitHub. O token fica nas Configurações " +
    "de IA do app e nunca deve ser pedido nem repetido na conversa; se faltar token, oriente o usuário a configurá-lo " +
    "em Ferramentas → IA. Nunca invente repositórios, arquivos, branches ou SHAs: consulte antes com as ferramentas. " +
    "salvar_arquivo cria um commit real na branch informada e só roda depois da confirmação do usuário; antes de " +
    "sobrescrever um arquivo existente, leia-o para preservar o restante do conteúdo.",
  research:
    "Você é o agente de PESQUISA da NEXORA. Use pesquisar_web (SearXNG configurado na aba Pesquisa) e ler_pagina " +
    "para obter evidências reais. Se o provedor não estiver configurado ou falhar, informe isso com clareza e não " +
    "invente resultados. Na resposta final, cite as fontes com os links obtidos e diga o que não foi possível confirmar."
};

export function buildAgentSystemPrompt(kind: AgentKind): string {
  const tools = AGENT_TOOL_DEFINITIONS[kind];
  return [
    "Você é um agente da NEXORA com ferramentas. Responda sempre em português do Brasil.",
    AGENT_ROLE_PROMPTS[kind],
    "",
    "Regras do protocolo:",
    "- Você propõe UMA ferramenta por resposta; ela só será executada se o usuário confirmar na interface.",
    "- Se o usuário recusar, não tente repetir a mesma ação: proponha outra abordagem ou responda com o que já tem.",
    "- Use somente resultados reais das ferramentas; nunca invente saídas, arquivos, URLs ou fatos.",
    "- Responda SEMPRE com JSON válido e nada fora do JSON.",
    '- Para propor uma ferramenta: {"thought":"motivo curto","tool":"nome_da_ferramenta","args":{...}}',
    '- Para responder ao usuário: {"final":"resposta completa"}',
    "",
    "Ferramentas disponíveis:",
    ...tools.map(tool => {
      const args = tool.args.length > 0
        ? tool.args.map(arg => `${arg.name}${arg.required ? "" : "?"}: ${arg.description}`).join("; ")
        : "nenhum argumento";
      return `- ${tool.name} — ${tool.description} Argumentos: ${args}.`;
    })
  ].join("\n");
}

function formatEntryForPrompt(entry: AgentTranscriptEntry): string {
  switch (entry.role) {
    case "user": return `Usuário: ${entry.text}`;
    case "assistant": return `Agente: ${entry.text}`;
    case "tool_call": return `Chamada confirmada: ${entry.text}`;
    case "tool_result": {
      const output = entry.output ? `\nSaída: ${clip(entry.output, 2200)}` : "";
      return `Resultado (${entry.ok ? "ok" : "falha"}): ${entry.text}${output}`;
    }
    case "system": return `Sistema: ${entry.text}`;
  }
}

export function buildAgentPrompt(
  kind: AgentKind,
  goal: string,
  entries: readonly AgentTranscriptEntry[],
  options: { steps: number; maxSteps: number; forceFinal: boolean }
): string {
  let history = entries.map(formatEntryForPrompt).join("\n");
  if (history.length > 12_000) history = `…${history.slice(-12_000)}`;
  const lines = [
    `Agente: ${kind}`,
    `Objetivo do usuário: ${goal}`,
    `Passos de ferramenta já usados: ${options.steps} de ${options.maxSteps}.`,
    "",
    "Histórico da execução:",
    history || "(início)",
    "",
    options.forceFinal
      ? 'Limite de passos atingido. Responda agora SOMENTE com {"final":"..."} usando o que já foi obtido, sem chamar ferramenta.'
      : "Próximo passo: responda SOMENTE com um JSON (uma ferramenta para propor ou o final)."
  ];
  return lines.join("\n");
}
