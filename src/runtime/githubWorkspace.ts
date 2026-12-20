import { linuxVm } from "../studio/linuxVm.ts";
import { GitHubConnector, MemoryWorkspace } from "../devintelligence/index.ts";
import { cleanRepoName } from "./repoName.ts";

/**
 * Importa um repositório do GitHub para o /workspace do Linux embutido.
 * É o "clone" real do app: a VM não tem git nem rede.
 */
export async function importRepoToVm(
  owner: string,
  repo: string,
  token: string | null,
  options: { maxFiles?: number } = {}
): Promise<{ files: Record<string, string>; branch: string }> {
  owner = cleanRepoName(owner);
  repo = cleanRepoName(repo);
  if (!owner || !repo) throw new Error("Repositório inválido.");
  const connector = new GitHubConnector({ tokenProvider: () => token || null });

  // A branch padrão é só informativa aqui; se a API estiver limitada (sem token),
  // seguimos: o snapshot é baixado sem a API e a branch é descoberta ao enviar.
  let branch = "main";
  try {
    branch = (await connector.getRepository(owner, repo)).defaultBranch;
  } catch {
    // sem token/limite: importInto ainda funciona pelo arquivo do repositório
  }

  const workspace = new MemoryWorkspace(`${owner}/${repo}`);
  await connector.importInto(workspace, owner, repo, undefined, options.maxFiles ?? 250);
  const files = workspace.toJSON();

  await linuxVm.boot();
  await linuxVm.pushProjectToVm(files);

  return { files, branch };
}
