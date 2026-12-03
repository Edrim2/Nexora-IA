import { normalizePath } from "./paths.ts";
import type { FileStat, TreeNode, WorkspaceFs } from "./types.ts";

/** Diretórios/arquivos sempre excluídos da análise. */
export const EXCLUDED_NAMES = new Set([
  ".git", "node_modules", "dist", "build", "out", ".next", ".nuxt",
  "coverage", ".gradle", ".idea", ".vscode", ".nexora-memory",
  "android/app/build", "android/build", ".cxx", ".turbo", ".cache",
  ".nexora-agent", "__pycache__", ".venv", "venv", "target", "Pods"
]);

export const BINARY_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svgz", "zip", "tar",
  "gz", "tgz", "bz2", "xz", "7z", "rar", "jar", "aar", "apk", "aab", "so",
  "dylib", "dll", "exe", "bin", "class", "dex", "woff", "woff2", "ttf",
  "otf", "eot", "mp3", "mp4", "mov", "avi", "mkv", "wav", "ogg", "webm",
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "sqlite", "db"
]);

export const MAX_ANALYSIS_FILE_BYTES = 512 * 1024;
export const MAX_ANALYSIS_FILES = 5000;

export function isExcluded(name: string): boolean {
  if (EXCLUDED_NAMES.has(name)) return true;
  if (name.startsWith(".nexora")) return true;
  // arquivos de ambiente com segredos nunca são lidos/analisados
  if (name === ".env" || name.startsWith(".env.")) return true;
  return false;
}

export function isBinaryPath(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  return BINARY_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
}

/** Lista recursivamente todos os arquivos, respeitando exclusões. */
export async function walk(fs: WorkspaceFs, dir = ""): Promise<FileStat[]> {
  const results: FileStat[] = [];
  const queue: string[] = [dir];

  while (queue.length > 0 && results.length < MAX_ANALYSIS_FILES) {
    const current = queue.shift()!;
    let entries: FileStat[];
    try {
      entries = await fs.list(current);
    } catch {
      continue;
    }

    for (const entry of entries) {
      const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
      if (isExcluded(name)) continue;

      if (entry.kind === "dir") {
        queue.push(entry.path);
      } else {
        if (isBinaryPath(entry.path)) continue;
        if (entry.size > MAX_ANALYSIS_FILE_BYTES) continue;
        results.push(entry);
        if (results.length >= MAX_ANALYSIS_FILES) break;
      }
    }
  }

  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

export async function readAll(fs: WorkspaceFs, files: FileStat[]): Promise<Array<{ path: string; content: string }>> {
  const out: Array<{ path: string; content: string }> = [];
  for (const file of files) {
    try {
      out.push({ path: normalizePath(file.path), content: await fs.read(file.path) });
    } catch {
      // Arquivo ilegível é ignorado, não inventado.
    }
  }
  return out;
}

/** Árvore para exibição. */
export async function buildTree(fs: WorkspaceFs, dir = "", maxDepth = 4): Promise<TreeNode> {
  const name = dir === "" ? "." : dir.slice(dir.lastIndexOf("/") + 1);
  const node: TreeNode = { name, path: dir, kind: "dir", children: [] };

  let entries: FileStat[];
  try {
    entries = await fs.list(dir);
  } catch {
    return node;
  }

  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.path.localeCompare(b.path);
  });

  for (const entry of entries) {
    const base = entry.path.slice(entry.path.lastIndexOf("/") + 1);
    if (isExcluded(base)) continue;

    if (entry.kind === "dir") {
      node.children!.push(
        maxDepth > 0 ? await buildTree(fs, entry.path, maxDepth - 1) : { name: base, path: entry.path, kind: "dir" }
      );
    } else {
      node.children!.push({ name: base, path: entry.path, kind: "file", size: entry.size });
    }
  }

  return node;
}
