import type { GitHubConnector, GitHubPullRequest } from "../devintelligence/index.ts";
import { computeWorkspaceChanges } from "./workspaceDiff.ts";

/**
 * Publica as alterações de um workspace como branch + commit + Pull Request.
 * O push é sempre para uma branch nova - nunca para a branch principal.
 */
export interface PublishOptions {
  connector: GitHubConnector;
  owner: string;
  repo: string;
  baseBranch: string;
  baseFiles: Record<string, string>;
  currentFiles: Record<string, string>;
  message: string;
  prTitle: string;
  prBody: string;
}

export interface PublishResult {
  branch: string;
  sha: string;
  url: string | null;
  pullRequest: GitHubPullRequest | null;
  changedFiles: number;
}

export async function publishWorkspaceChanges(options: PublishOptions): Promise<PublishResult> {
  const changes = computeWorkspaceChanges(options.baseFiles, options.currentFiles);
  if (changes.length === 0) throw new Error("Nenhuma alteração para enviar.");

  const branch = `nexora/code-${Date.now().toString(36)}`;
  let created: { branch: string; sha: string };
  try {
    created = await options.connector.createBranch(
      options.owner,
      options.repo,
      options.baseBranch,
      branch
    );
  } catch {
    // Branch base desconhecida/errada: usa a padrão do repositório.
    const info = await options.connector.getRepository(options.owner, options.repo);
    created = await options.connector.createBranch(
      options.owner,
      options.repo,
      info.defaultBranch,
      branch
    );
  }

  const prepared = await options.connector.prepareCommit({
    owner: options.owner,
    repo: options.repo,
    branch: created.branch,
    message: options.message,
    changes
  });

  const pushed = await options.connector.push(prepared, { authorized: true });

  let pullRequest: GitHubPullRequest | null = null;
  try {
    pullRequest = await options.connector.createPullRequest({
      owner: options.owner,
      repo: options.repo,
      title: options.prTitle,
      head: branch,
      base: options.baseBranch,
      body: options.prBody
    });
  } catch {
    // Commit já foi enviado; PR pode ser criado depois manualmente.
    pullRequest = null;
  }

  return {
    branch,
    sha: pushed.sha,
    url: pushed.url,
    pullRequest,
    changedFiles: changes.length
  };
}
