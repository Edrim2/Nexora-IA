/**
 * Tipo e rótulo de arquivo para os cartões do chat.
 * Puro e testável.
 */
export type FileKind = "html" | "code" | "text";

const LABELS: Record<string, string> = {
  html: "HTML", htm: "HTML", css: "CSS", js: "JavaScript", mjs: "JavaScript",
  cjs: "JavaScript", jsx: "JavaScript", ts: "TypeScript", tsx: "TypeScript",
  json: "JSON", md: "Markdown", txt: "Texto", sh: "Shell", py: "Python",
  java: "Java", kt: "Kotlin", go: "Go", rs: "Rust", xml: "XML", yml: "YAML",
  yaml: "YAML", sql: "SQL", c: "C", h: "C", cpp: "C++", vue: "Vue"
};

export function fileExtension(path: string): string {
  const name = (path ?? "").split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function fileLabel(path: string): string {
  const ext = fileExtension(path);
  return LABELS[ext] ?? (ext ? ext.toUpperCase() : "Arquivo");
}

export function fileKind(path: string): FileKind {
  const ext = fileExtension(path);
  if (ext === "html" || ext === "htm") return "html";
  if (["css", "js", "mjs", "cjs", "jsx", "ts", "tsx", "json", "sh", "py", "java", "kt", "go", "rs", "xml", "yml", "yaml", "sql", "c", "h", "cpp", "vue"].includes(ext)) {
    return "code";
  }
  return "text";
}

/** HTML pode ser executado no visualizador (iframe sandbox). */
export function isRunnableHtml(path: string): boolean {
  return fileKind(path) === "html";
}

export function formatBytes(bytes: number): string {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}

export function fileName(path: string): string {
  return (path ?? "").split("/").pop() || path;
}
