/**
 * Comparação de workspaces: o que mudou entre o estado inicial e o atual.
 * Puro e testável; usado pelo modo Code e pelo Terminal.
 */
import { unifiedDiff } from "../devintelligence/diff.ts";

export interface WorkspaceChange {
  path: string;
  before: string | null;
  after: string | null;
}

export function computeWorkspaceChanges(
  baseFiles: Record<string, string>,
  currentFiles: Record<string, string>
): WorkspaceChange[] {
  const changes: WorkspaceChange[] = [];

  for (const [path, after] of Object.entries(currentFiles)) {
    const before = baseFiles[path] ?? null;
    if (before !== after) changes.push({ path, before, after });
  }
  for (const path of Object.keys(baseFiles)) {
    if (!(path in currentFiles)) changes.push({ path, before: baseFiles[path], after: null });
  }

  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

export function computeWorkspaceDiffs(
  baseFiles: Record<string, string>,
  currentFiles: Record<string, string>,
  maxFiles = 40
): Array<{ path: string; diff: string }> {
  return computeWorkspaceChanges(baseFiles, currentFiles)
    .slice(0, maxFiles)
    .map(change => ({
      path: change.path,
      diff: unifiedDiff(change.before ?? "", change.after ?? "", {
        fromFile: `a/${change.path}`,
        toFile: change.after === null ? "/dev/null" : `b/${change.path}`
      })
    }));
}
