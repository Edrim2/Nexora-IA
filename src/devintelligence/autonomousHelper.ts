/**
 * Etapa 2 & 3: Refinamento do Loop de Feedback do DevBrain e Utilitário de Pull Request / Branch
 */

import type { WorkspaceFs, CommandRunner } from "./types.ts";

export interface PullRequestPayload {
  owner: string;
  repo: string;
  branch: string;
  baseBranch: string;
  title: string;
  body: string;
}

export function buildPullRequestPayload(
  owner: string,
  repo: string,
  branch: string,
  missionTitle: string,
  summary: string,
  baseBranch: string = "main"
): PullRequestPayload {
  return {
    owner,
    repo,
    branch,
    baseBranch,
    title: `[Nexora AI] ${missionTitle}`,
    body: `### Resumo da Missão Autônoma\n\n${summary}\n\n---\n*Gerado automaticamente pela Nexora AI para apoiar o desenvolvedor.*`
  };
}
