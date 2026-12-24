/**
 * Extrai os caminhos de arquivos criados/editados a partir dos passos de uma
 * missão (ferramentas `write`/`edit`/`patch` e redirecionamentos `> arquivo`).
 * Puro e testável.
 */
export interface MissionStepLike {
  command: string;
  output?: string;
  error?: string;
}

const FILE_PATTERN = /[\w./-]+\.[A-Za-z0-9]{1,8}/g;

export function filesFromMissionSteps(steps: readonly MissionStepLike[], max = 20): string[] {
  const found = new Set<string>();

  for (const step of steps) {
    const command = step.command ?? "";

    // Ferramentas estruturadas: "write src/a.ts (123 chars)" / "edit/patch src/a.ts"
    const tool = command.match(/^(?:write|edit|patch)\s+(\S+)/i);
    if (tool) {
      found.add(tool[1]);
      continue;
    }

    // Shell: redirecionamentos > arquivo / >> arquivo
    for (const match of command.matchAll(/>>?\s*([\w./-]+\.[A-Za-z0-9]{1,8})/g)) {
      found.add(match[1]);
    }

    // Shell: sed -i em arquivo
    for (const match of command.matchAll(/sed\s+-i[^;|&]*?\s([\w./-]+\.[A-Za-z0-9]{1,8})/g)) {
      found.add(match[1]);
    }
  }

  return [...found]
    .filter(path => !path.startsWith("/dev/") && !path.includes(".."))
    .slice(0, max);
}

/** Resume o log da missão para o chat: erros sempre, comandos compactos. */
export function compactMissionLog(
  events: ReadonlyArray<{ type: string; text: string }>,
  maxCommands = 30
): { commands: string[]; errors: string[] } {
  const commands: string[] = [];
  const errors: string[] = [];
  for (const event of events) {
    if (event.type === "command" || event.type === "action") commands.push(event.text);
    if (event.type === "error") errors.push(event.text);
  }
  return { commands: commands.slice(-maxCommands), errors: errors.slice(-10) };
}

/** Marca um arquivo como alterado com base no snapshot anterior. */
export function changedFiles(
  before: Record<string, string>,
  after: Record<string, string>,
  max = 20
): string[] {
  const changed: string[] = [];
  for (const [path, content] of Object.entries(after)) {
    if (before[path] !== content) changed.push(path);
    if (changed.length >= max) return changed;
  }
  for (const path of Object.keys(before)) {
    if (!(path in after)) changed.push(path);
    if (changed.length >= max) return changed;
  }
  return changed;
}

export { FILE_PATTERN };
