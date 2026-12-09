/**
 * NEXORA Linux VM workspace helpers (portáveis e testáveis).
 *
 * O terminal Linux do NEXORA opera num filesystem virtual (9p) exposto pela VM
 * (v86). Essas funções normalizam caminhos e encapsulam a persistência do
 * workspace virtual em `localStorage`, para que os arquivos criados/alterados
 * dentro do Linux sobrevivam ao reinício do emulador/app.
 */

export const LINUX_WORKSPACE_KEY = "nexora.linux.workspace.v1";

const MAX_WORKSPACE_BYTES = 3 * 1024 * 1024;

/**
 * Normaliza um caminho de projeto para um caminho relativo seguro.
 * Rejeita `..`, caminhos absolutos e caracteres perigosos para uso como chave.
 */
export function normalizeWorkspacePath(raw: string): string {
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
    throw new Error("Caminho de arquivo deve ser relativo.");
  }
  const out: string[] = [];
  for (const part of raw.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") throw new Error("Caminho de arquivo não pode conter '..': " + raw);
    if (part.length > 120) throw new Error("Caminho de arquivo muito longo.");
    if (/[\u0000-\u001f\u007f]/.test(part)) throw new Error("Caminho de arquivo inválido.");
    out.push(part);
  }
  return out.join("/");
}

/**
 * Converte caminho relativo do projeto para caminho no filesystem virtual da VM.
 * Ex.: "src/main.ts" -> "/src/main.ts" (o guest monta isso em /workspace).
 */
export function workspaceFileName(projectPath: string): string {
  const norm = normalizeWorkspacePath(projectPath);
  if (!norm) throw new Error("Caminho de arquivo inválido.");
  if (norm.startsWith("/") || norm.startsWith("./") || norm.startsWith("../")) {
    throw new Error("Caminho de arquivo deve ser relativo.");
  }
  return `/${norm}`;
}

/**
 * Converte caminho do filesystem virtual da VM para caminho relativo do projeto.
 */
export function guestPathToProject(fsPath: string): string {
  const norm = normalizeWorkspacePath(fsPath.replace(/^\/workspace\//, "").replace(/^\//, ""));
  if (!norm) throw new Error("Caminho dentro do Linux inválido.");
  return norm;
}

export function encodeWorkspace(files: Record<string, string>): string {
  const json = JSON.stringify(files);
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > MAX_WORKSPACE_BYTES) {
    throw new Error("Workspace do Linux excede o tamanho máximo suportado para persistência.");
  }
  return json;
}

export function decodeWorkspace(raw: string | null | undefined): Record<string, string> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const files: Record<string, string> = {};
    let bytes = 0;
    for (const [path, content] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof content !== "string") return null;
      const segments = path.replace(/\\/g, "/").split("/");
      if (path.startsWith("/") || segments.includes("..") || segments.includes(".")) return null;
      const norm = normalizeWorkspacePath(path);
      if (!norm || norm.includes("..")) return null;
      bytes += content.length;
      files[norm] = content;
    }
    if (bytes > MAX_WORKSPACE_BYTES * 2) return null;
    return files;
  } catch {
    return null;
  }
}
