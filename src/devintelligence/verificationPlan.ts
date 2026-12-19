/**
 * Planejamento de verificação: a partir dos arquivos do projeto, descobre
 * quais checagens fazem sentido (testes, typecheck, lint, build) na ordem certa.
 * Puro e testável - quem executa é o CommandRunner.
 */
export interface VerificationCheck {
  id: string;
  label: string;
  command: string;
  kind: "typecheck" | "lint" | "test" | "build";
  required: boolean;
  reason: string;
}

const MAX_CHECKS = 7;

function parsePackageJson(files: Record<string, string>): Record<string, unknown> | null {
  const raw = files["package.json"];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function hasFile(files: Record<string, string>, pattern: RegExp): boolean {
  return Object.keys(files).some(path => pattern.test(path));
}

export function planVerification(files: Record<string, string>): VerificationCheck[] {
  const checks: VerificationCheck[] = [];
  const pkg = parsePackageJson(files);
  const scripts = (pkg?.scripts && typeof pkg.scripts === "object")
    ? pkg.scripts as Record<string, unknown>
    : {};
  const hasScript = (name: string) => typeof scripts[name] === "string";

  // Node/TypeScript
  if (hasScript("typecheck")) {
    checks.push({ id: "typecheck", label: "Typecheck (script)", command: "npm run typecheck", kind: "typecheck", required: true, reason: "package.json tem script typecheck" });
  } else if (files["tsconfig.json"]) {
    checks.push({ id: "typecheck-tsc", label: "Typecheck (tsc)", command: "npx tsc --noEmit", kind: "typecheck", required: true, reason: "tsconfig.json presente" });
  }
  if (hasScript("lint")) {
    checks.push({ id: "lint", label: "Lint", command: "npm run lint", kind: "lint", required: false, reason: "package.json tem script lint" });
  }
  if (hasScript("test")) {
    checks.push({ id: "test", label: "Testes (script)", command: "npm test", kind: "test", required: true, reason: "package.json tem script test" });
  } else if (hasFile(files, /(^|\/)[^/]+\.test\.(ts|js|mjs|tsx|jsx)$/) || hasFile(files, /(^|\/)tests?\//)) {
    checks.push({ id: "test-node", label: "Testes (node --test)", command: "node --test", kind: "test", required: true, reason: "arquivos de teste detectados" });
  }
  if (hasScript("build")) {
    checks.push({ id: "build", label: "Build", command: "npm run build", kind: "build", required: false, reason: "package.json tem script build" });
  }

  // Go
  if (files["go.mod"]) {
    checks.push({ id: "go-test", label: "Go test", command: "go test ./...", kind: "test", required: true, reason: "go.mod presente" });
    checks.push({ id: "go-vet", label: "Go vet", command: "go vet ./...", kind: "lint", required: false, reason: "go.mod presente" });
  }

  // Rust
  if (files["Cargo.toml"]) {
    checks.push({ id: "cargo-test", label: "Cargo test", command: "cargo test", kind: "test", required: true, reason: "Cargo.toml presente" });
    checks.push({ id: "cargo-clippy", label: "Clippy", command: "cargo clippy -- -D warnings", kind: "lint", required: false, reason: "Cargo.toml presente" });
  }

  // Python
  if (hasFile(files, /(^|\/)(pyproject\.toml|pytest\.ini|setup\.cfg)$/) || hasFile(files, /\.py$/)) {
    checks.push({ id: "pytest", label: "Pytest", command: "python -m pytest -q", kind: "test", required: true, reason: "projeto Python detectado" });
  }

  // Java/Kotlin (Android)
  if (hasFile(files, /(^|\/)gradlew(\.bat)?$/) || files["build.gradle"] || files["build.gradle.kts"]) {
    checks.push({ id: "gradle-test", label: "Gradle test", command: "./gradlew test", kind: "test", required: true, reason: "projeto Gradle detectado" });
  }

  // Sem duplicar comandos e com limite.
  const seen = new Set<string>();
  return checks.filter(check => {
    if (seen.has(check.command)) return false;
    seen.add(check.command);
    return true;
  }).slice(0, MAX_CHECKS);
}

export function describePlan(checks: readonly VerificationCheck[]): string {
  if (checks.length === 0) {
    return "Nenhuma verificação automática detectada nos arquivos atuais.";
  }
  return checks
    .map(check => `${check.required ? "obrigatória" : "opcional"} · ${check.label}: ${check.command}`)
    .join("\n");
}
