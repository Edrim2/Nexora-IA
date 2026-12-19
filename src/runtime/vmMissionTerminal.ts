import { linuxVm } from "../studio/linuxVm.ts";
import { parseGitCloneCommand, type MissionTerminal } from "./MissionRunner.ts";

/**
 * Terminal das missões rodando no Linux embutido (v86).
 *
 * Além de executar comandos, entende `git clone` de repositório GitHub: a VM
 * não tem git nem rede, então o repositório é importado pela API e gravado em
 * /workspace. A IA continua trabalhando nos arquivos normalmente.
 */
export interface VmMissionTerminalOptions {
  /** Importa owner/repo e devolve uma mensagem com o resultado. */
  importRepo: (owner: string, repo: string) => Promise<string>;
  /** Repositórios que já estão no workspace (evita importar duas vezes). */
  initialImported?: Iterable<string>;
}

export function createVmMissionTerminal(options: VmMissionTerminalOptions): MissionTerminal {
  const imported = new Set(
    [...(options.initialImported ?? [])].map(item => item.toLowerCase())
  );

  return {
    async run(command, runOptions) {
      const clone = parseGitCloneCommand(command);
      if (clone) {
        const key = `${clone.owner}/${clone.repo}`.toLowerCase();
        if (imported.has(key)) {
          return `Repositório ${clone.owner}/${clone.repo} já está em /workspace.`;
        }
        const message = await options.importRepo(clone.owner, clone.repo);
        imported.add(key);
        return message;
      }
      return linuxVm.runCommand(command, { timeoutMs: runOptions?.timeoutMs });
    },
    pushFiles: files => linuxVm.pushProjectToVm(files),
    readFiles: () => linuxVm.pullFromVm()
  };
}
