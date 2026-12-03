/**
 * Scanner de segredos. NUNCA devolve o segredo em claro.
 * Usado pelo `RepoAnalyzer`, `ProjectMemory` e `GitHubConnector`.
 */

export interface SecretPattern {
  kind: string;
  pattern: RegExp;
  /** Caracteres a manter na excerpt redigida. */
  keepPrefix: number;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  { kind: "github-token", pattern: /\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, keepPrefix: 4 },
  { kind: "github-token", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, keepPrefix: 11 },
  { kind: "openai-key", pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g, keepPrefix: 3 },
  { kind: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, keepPrefix: 7 },
  { kind: "aws-access-key", pattern: /\bAKIA[0-9A-Z]{16}\b/g, keepPrefix: 4 },
  { kind: "google-api-key", pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g, keepPrefix: 4 },
  { kind: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, keepPrefix: 4 },
  { kind: "private-key", pattern: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g, keepPrefix: 0 },
  { kind: "jwt", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, keepPrefix: 3 },
  {
    kind: "assignment-secret",
    pattern: /\b(?:api[_-]?key|secret|password|passwd|token|access[_-]?key|client[_-]?secret)\b\s*[:=]\s*["']?([A-Za-z0-9_\-.=+/]{8,})["']?/gi,
    keepPrefix: 0
  }
];

const REDACTED = "[REDIGIDO]";

/** Substitui segredos conhecidos por `[REDIGIDO]`. */
export function redactSecrets(text: string): string {
  let output = text;
  for (const { pattern } of SECRET_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
    output = output.replace(re, match => {
      // Mantém a chave atribuída visível, redige o valor.
      const assignment = /^(\b(?:api[_-]?key|secret|password|passwd|token|access[_-]?key|client[_-]?secret)\b\s*[:=]\s*["']?)/i.exec(match);
      if (assignment) return `${assignment[1]}${REDACTED}`;
      return REDACTED;
    });
  }
  return output;
}

export interface SecretFinding {
  kind: string;
  path: string;
  line: number;
  excerpt: string;
}

/** Excerpt redigida, nunca o segredo. */
function redactedExcerpt(line: string, matchText: string, keepPrefix: number): string {
  const index = line.indexOf(matchText);
  const before = index >= 0 ? line.slice(0, index) : "";
  const after = index >= 0 ? line.slice(index + matchText.length) : "";
  const kept = keepPrefix > 0 ? matchText.slice(0, keepPrefix) : "";
  return `${redactSecrets(before)}${kept}${REDACTED}${redactSecrets(after)}`.trim().slice(0, 160);
}

export function scanTextForSecrets(text: string, path = ""): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = text.split(/\r?\n/);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    for (const { kind, pattern, keepPrefix } of SECRET_PATTERNS) {
      const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
      let match: RegExpExecArray | null;
      while ((match = re.exec(line)) !== null) {
        // Para `assignment-secret`, o grupo 1 é o valor; usa o match inteiro.
        const matchText = match[0];
        findings.push({
          kind,
          path,
          line: lineIndex + 1,
          excerpt: redactedExcerpt(line, matchText, keepPrefix)
        });
        if (match.index === re.lastIndex) re.lastIndex++;
      }
    }
  }

  return findings;
}

/** `true` se o texto parece conter segredos. */
export function containsSecret(text: string): boolean {
  return scanTextForSecrets(text).length > 0;
}
