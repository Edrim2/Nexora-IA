// Apoio ao editor de arquivos do GitHub no Studio: filtrar a árvore remota,
// montar a alteração de um único arquivo e acompanhar o que já foi enviado.

export interface RemoteTreeEntry {
  path: string;
  type: string;
  sha: string;
  size: number;
}

export interface RemoteFileEdit {
  path: string;
  /** Conteúdo carregado do GitHub (última versão confirmada). */
  original: string;
  /** Conteúdo atual no editor. */
  content: string;
}

export function filterRemoteFiles(
  tree: readonly RemoteTreeEntry[],
  query: string,
  limit = 400
): RemoteTreeEntry[] {
  const q = query.trim().toLowerCase();
  const max = Math.max(1, Math.min(2000, Math.floor(limit) || 400));
  const files = tree.filter(entry => entry.type === "blob" && typeof entry.path === "string" && entry.path.length > 0);
  const filtered = q ? files.filter(entry => entry.path.toLowerCase().includes(q)) : files;
  return filtered.slice(0, max);
}

export function defaultCommitMessage(path: string, message: string): string {
  const clean = message.trim();
  if (clean) return clean;
  return `edit: ${path}`.slice(0, 4096);
}

export function hasRemoteChanges(file: RemoteFileEdit | null): boolean {
  return !!file && file.content !== file.original;
}

/** Alteração única para `prepareCommit`; vazio quando nada mudou. */
export function buildFileCommitChanges(
  file: RemoteFileEdit | null
): Array<{ path: string; before: string; after: string }> {
  if (!file || !hasRemoteChanges(file)) return [];
  return [{ path: file.path, before: file.original, after: file.content }];
}

/** Depois do push autorizado: o conteúdo enviado vira a nova base. */
export function applyPushedRemoteFile(
  file: RemoteFileEdit,
  pushedContent: string | null
): RemoteFileEdit {
  return { ...file, original: pushedContent ?? file.content };
}
