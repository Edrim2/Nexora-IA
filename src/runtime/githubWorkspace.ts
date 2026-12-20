import { linuxVm } from "../studio/linuxVm.ts";
import { GitHubConnector, MemoryWorkspace } from "../devintelligence/index.ts";
import { cleanRepoName } from "./repoName.ts";
import { appFetchBinary } from "../app/capacitorFetch.ts";

/**
 * Importa um repositório do GitHub para o /workspace do Linux embutido.
 * É o "clone" real do app: a VM não tem git nem rede.
 */
export async function importRepoToVm(
  owner: string,
  repo: string,
  token: string | null,
  options: { maxFiles?: number; ref?: string } = {}
): Promise<{ files: Record<string, string>; branch: string }> {
  owner = cleanRepoName(owner);
  repo = cleanRepoName(repo);
  if (!owner || !repo) throw new Error("Repositório inválido.");
  const connector = new GitHubConnector({
    tokenProvider: () => token || null,
    binaryFetch: appFetchBinary
  });

  // A branch padrão é só informativa aqui; se a API estiver limitada (sem token),
  // seguimos: o snapshot é baixado sem a API e a branch é descoberta ao enviar.
  const requestedRef = (options.ref ?? "").trim();
  let branch = requestedRef || "main";
  if (!requestedRef) {
    try {
      branch = (await connector.getRepository(owner, repo)).defaultBranch;
    } catch {
      // sem token/limite: importInto ainda funciona pelo arquivo do repositório
    }
  }

  const workspace = new MemoryWorkspace(`${owner}/${repo}`);
  try {
    await connector.importInto(
      workspace, owner, repo,
      requestedRef || undefined,
      options.maxFiles ?? 250
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/rate limit|HTTP 403/i.test(message)) {
      throw new Error(
        "Limite de requisições do GitHub atingido para este IP. " +
        "Configure um token em Configurações → IA → Token do GitHub para subir o limite, ou tente mais tarde."
      );
    }
    throw error;
  }
  const files = workspace.toJSON();

  await linuxVm.boot();
  await linuxVm.pushProjectToVm(files);

  return { files, branch };
}
