/** Normalização e segurança de caminhos dentro do workspace. */

const FORBIDDEN_SEGMENTS = new Set([".git", ".ssh", ".aws", ".gnupg", "node_modules/.cache"]);

export function normalizePath(input: string): string {
  if (typeof input !== "string") throw new Error("Caminho deve ser string.");
  if (input.includes("\0")) throw new Error("Caminho contém caractere nulo.");

  // Unifica separadores e remove prefixo de drive/raiz.
  let p = input.replace(/\\/g, "/").trim();
  p = p.replace(/^[a-zA-Z]:/, "");
  while (p.startsWith("/")) p = p.slice(1);
  while (p.startsWith("./")) p = p.slice(2);

  const segments: string[] = [];
  for (const segment of p.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      // Saída do workspace bloqueada.
      throw new Error(`Caminho fora do workspace bloqueado: ${input}`);
    }
    segments.push(segment);
  }

  return segments.join("/");
}

export function isPathSafe(input: string): boolean {
  try {
    const normalized = normalizePath(input);
    return !normalized.split("/").some(seg => FORBIDDEN_SEGMENTS.has(seg));
  } catch {
    return false;
  }
}

/** `a/b` + `c` => `a/b/c`. */
export function joinPath(base: string, ...parts: string[]): string {
  const root = normalizePath(base);
  const rest = parts.map(part => normalizePath(part)).filter(Boolean);
  return [root, ...rest].filter(Boolean).join("/");
}

export function parentPath(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? "" : normalized.slice(0, index);
}

export function baseName(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? normalized : normalized.slice(index + 1);
}

export function extensionOf(path: string): string {
  const name = baseName(path);
  const index = name.lastIndexOf(".");
  return index <= 0 ? "" : name.slice(index + 1).toLowerCase();
}

/** `true` se `path` está dentro de `root`. */
export function isInsideRoot(root: string, path: string): boolean {
  const r = normalizePath(root);
  const p = normalizePath(path);
  if (r === "") return true;
  return p === r || p.startsWith(r + "/");
}

/** Bloqueia escrita em metadados sensíveis. */
export function assertWritablePath(path: string): void {
  const normalized = normalizePath(path);
  if (normalized === "") throw new Error("Caminho vazio.");
  const segments = normalized.split("/");
  for (const segment of segments) {
    if (FORBIDDEN_SEGMENTS.has(segment)) {
      throw new Error(`Escrita bloqueada em ${segment}.`);
    }
  }
  const name = segments[segments.length - 1].toLowerCase();
  if (name === ".env" || name.startsWith(".env.")) {
    throw new Error("Escrita bloqueada em arquivo de ambiente (.env).");
  }
}
