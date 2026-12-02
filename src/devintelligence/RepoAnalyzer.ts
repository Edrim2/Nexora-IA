import { readAll, walk, isBinaryPath } from "./WorkspaceFs.ts";
import { normalizePath, baseName } from "./paths.ts";
import { scanTextForSecrets } from "./secrets.ts";
import type {
  LanguageStat,
  ManifestInfo,
  RepoAnalysis,
  SecretFinding,
  WorkspaceFs
} from "./types.ts";

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  kt: "Kotlin", kts: "Kotlin", java: "Java", groovy: "Groovy",
  swift: "Swift", m: "Objective-C", mm: "Objective-C++", c: "C", h: "C",
  cpp: "C++", cc: "C++", hpp: "C++", cs: "C#", rs: "Rust", go: "Go",
  py: "Python", rb: "Ruby", php: "PHP", css: "CSS", scss: "SCSS", sass: "SCSS",
  less: "Less", html: "HTML", htm: "HTML", vue: "Vue", svelte: "Svelte",
  json: "JSON", jsonc: "JSON", yml: "YAML", yaml: "YAML", toml: "TOML",
  xml: "XML", md: "Markdown", mdx: "Markdown", sql: "SQL", sh: "Shell",
  bash: "Shell", zsh: "Shell", ps1: "PowerShell", gradle: "Gradle",
  ktlint: "Kotlin", proto: "Protocol Buffers", graphql: "GraphQL"
};

const TEXT_EXTENSIONS = new Set(Object.keys(LANGUAGE_BY_EXTENSION).concat([
  "txt", "env", "example", "gitignore", "editorconfig", "properties", "ini",
  "cfg", "conf", "lock", "dockerfile", "makefile"
]));

const MANIFEST_NAMES: Record<string, ManifestInfo["kind"]> = {
  "package.json": "package.json",
  "package-lock.json": "package-lock.json",
  "yarn.lock": "yarn.lock",
  "pnpm-lock.yaml": "pnpm-lock.yaml",
  "build.gradle": "build.gradle",
  "build.gradle.kts": "build.gradle",
  "settings.gradle": "settings.gradle",
  "settings.gradle.kts": "settings.gradle",
  "gradle.properties": "gradle.properties",
  "tsconfig.json": "tsconfig.json",
  "capacitor.config.ts": "capacitor.config.ts",
  "capacitor.config.json": "capacitor.config.ts",
  "AndroidManifest.xml": "AndroidManifest.xml",
  "CMakeLists.txt": "CMakeLists.txt",
  "Cargo.toml": "Cargo.toml",
  "pyproject.toml": "pyproject.toml",
  "requirements.txt": "requirements.txt"
};

const LOCKFILES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "gradle.lockfile"]);

const ENTRY_POINT_HINTS = [
  "src/main.tsx", "src/main.ts", "src/index.tsx", "src/index.ts", "src/App.tsx",
  "src/main/java", "index.html", "app.json", "MainActivity.java", "MainActivity.kt",
  "src/lib.rs", "main.py", "app.py", "server/src/index.ts"
];

const TODO_PATTERN = /\b(TODO|FIXME|XXX|HACK|NEXORA-TODO)\b/g;

export const DEFAULT_EXCLUDED_REPORT = [
  ".git", "node_modules", "dist", "build", ".gradle", "coverage"
];

export class RepoAnalyzer {
  private readonly fs: WorkspaceFs;
  constructor(fs: WorkspaceFs) { this.fs = fs; }

  async analyze(root = ""): Promise<RepoAnalysis> {
    const files = await walk(this.fs, root);
    const sources = await readAll(this.fs, files);

    const languages = new Map<string, { files: number; bytes: number }>();
    const manifests: ManifestInfo[] = [];
    let totalBytes = 0;
    let todoCount = 0;
    let hasGit = false;
    let hasLockfile = false;
    let readme: string | null = null;
    const secretFindings: SecretFinding[] = [];

    // `.git` é excluído do walk; verificamos explicitamente.
    try {
      hasGit = await this.fs.exists(joinRoot(root, ".git"));
    } catch { hasGit = false; }

    for (const { path, content } of sources) {
      const name = baseName(path);
      const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";

      totalBytes += content.length;
      if (!isBinaryPath(path) && TEXT_EXTENSIONS.has(extension)) {
        const language = LANGUAGE_BY_EXTENSION[extension] ?? "Outro";
        const bucket = languages.get(language) ?? { files: 0, bytes: 0 };
        bucket.files += 1;
        bucket.bytes += content.length;
        languages.set(language, bucket);
      }

      const todos = content.match(TODO_PATTERN);
      if (todos) todoCount += todos.length;

      secretFindings.push(...scanTextForSecrets(content, path).map(f => ({
        kind: f.kind, path: f.path, line: f.line, excerpt: f.excerpt
      })));

      if (LOCKFILES.has(name)) hasLockfile = true;

      const manifestKind = MANIFEST_NAMES[name];
      if (manifestKind) {
        manifests.push(buildManifest(path, manifestKind, content));
      }

      if (readme === null && /^readme(\.(md|txt|markdown))?$/i.test(name)) {
        readme = content.slice(0, 8000);
      }
    }

    const rootPackage = manifests.find(m => m.kind === "package.json" && !m.path.includes("/"));
    const scripts = rootPackage?.scripts ?? {};

    const entryPoints = sources
      .map(s => s.path)
      .filter(path => ENTRY_POINT_HINTS.some(hint => path === hint || path.endsWith("/" + hint)))
      .slice(0, 20);

    const packageManager = detectPackageManager(manifests);

    return {
      root: normalizePath(root),
      totalFiles: sources.length,
      totalDirectories: countDirectories(sources),
      totalBytes,
      languages: [...languages.entries()]
        .map(([language, stat]): LanguageStat => ({ language, ...stat }))
        .sort((a, b) => b.files - a.files),
      manifests,
      packageManager,
      scripts,
      testCommands: detectCommands(scripts, manifests, "test"),
      buildCommands: detectCommands(scripts, manifests, "build"),
      lintCommands: detectCommands(scripts, manifests, "lint"),
      entryPoints,
      structure: { name: root === "" ? "." : baseName(root), path: normalizePath(root), kind: "dir", children: [] },
      readme,
      hasGit,
      hasLockfile,
      todoCount,
      secretFindings,
      excluded: DEFAULT_EXCLUDED_REPORT,
      generatedAt: Date.now()
    };
  }
}

function joinRoot(root: string, name: string): string {
  const base = normalizePath(root);
  return base === "" ? name : `${base}/${name}`;
}

function countDirectories(sources: Array<{ path: string }>): number {
  const dirs = new Set<string>();
  for (const { path } of sources) {
    let index = path.lastIndexOf("/");
    while (index > 0) {
      dirs.add(path.slice(0, index));
      index = path.lastIndexOf("/", index - 1);
    }
  }
  return dirs.size;
}

function buildManifest(path: string, kind: ManifestInfo["kind"], raw: string): ManifestInfo {
  const info: ManifestInfo = { path, kind, raw: raw.slice(0, 4000) };

  if (kind === "package.json") {
    try {
      const parsed = JSON.parse(raw) as {
        name?: string; version?: string; scripts?: Record<string, string>;
      };
      info.name = parsed.name;
      info.version = parsed.version;
      info.scripts = parsed.scripts ?? {};
    } catch {
      // package.json inválido é informação real, não erro fatal.
    }
  }

  return info;
}

function detectPackageManager(manifests: ManifestInfo[]): string | null {
  const names = new Set(manifests.map(m => baseName(m.path)));
  if (names.has("pnpm-lock.yaml")) return "pnpm";
  if (names.has("yarn.lock")) return "yarn";
  if (names.has("package-lock.json")) return "npm";
  if (names.has("package.json")) return "npm";
  if (names.has("build.gradle") || names.has("settings.gradle")) return "gradle";
  if (names.has("Cargo.toml")) return "cargo";
  return null;
}

function detectCommands(
  scripts: Record<string, string>,
  manifests: ManifestInfo[],
  kind: "test" | "build" | "lint"
): string[] {
  const commands: string[] = [];
  const packageManager = detectPackageManager(manifests) ?? "npm";

  for (const [name, script] of Object.entries(scripts)) {
    const lower = name.toLowerCase();
    const matches = kind === "test"
      ? /^(test|tests|test:|check|vitest|jest)/.test(lower)
      : kind === "build"
        ? /^(build|assemble|compile|dist)/.test(lower)
        : /^(lint|format:check|check:lint)/.test(lower);

    if (matches) {
      commands.push(`${packageManager} run ${name}${packageManager === "yarn" ? "" : ""}`.trim());
    }
    void script;
  }

  // Gradle / Android.
  const hasGradle = manifests.some(m => m.kind === "build.gradle" || m.kind === "settings.gradle");
  if (hasGradle) {
    if (kind === "test") commands.push("./gradlew test");
    if (kind === "build") commands.push("./gradlew assembleDebug");
    if (kind === "lint") commands.push("./gradlew lint");
  }

  return [...new Set(commands)];
}
