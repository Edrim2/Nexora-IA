/**
 * Leitura de saída de testes: conta passados/falhados e extrai os nomes das
 * falhas de formatos comuns (node --test, Jest, Pytest, Go, Cargo).
 * Nunca inventa: campo sem evidência fica `null`.
 */
export interface TestReport {
  total: number | null;
  passed: number | null;
  failed: number | null;
  failures: string[];
  summary: string;
}

function num(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function firstMatch(text: string, patterns: RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1];
  }
  return undefined;
}

export function parseTestReport(output: string): TestReport {
  const text = output ?? "";
  const failures = new Set<string>();

  // Falhas nomeadas
  const named: RegExp[] = [
    /^✖\s+(.+?)(?:\s+\(\d+.*\))?$/gm,                       // node --test
    /^\s*✕\s+(.+?)$/gm,                                     // jest
    /^FAILED\s+(\S+)/gm,                                    // pytest
    /^--- FAIL:\s+(\S+)/gm,                                 // go test
    /^test (\S+) \.\.\. FAILED$/gm                          // cargo
  ];
  for (const pattern of named) {
    for (const match of text.matchAll(pattern)) {
      const name = match[1].trim();
      if (name && name.length < 300) failures.add(name);
    }
  }

  // Contagens
  let total = num(firstMatch(text, [
    /ℹ tests\s+(\d+)/,                                     // node --test
    /Tests:\s+.*?(\d+)\s+total/,                            // jest
    /(\d+) passed.*?(\d+) failed/                            // genérico
  ]));

  let passed = num(firstMatch(text, [
    /ℹ pass\s+(\d+)/,
    /Tests:\s+.*?(\d+)\s+passed/,
    /(\d+) passed/,
    /(\d+) test[s]? passed/i,
    /test result:.*?(\d+) passed/
  ]));

  let failed = num(firstMatch(text, [
    /ℹ fail\s+(\d+)/,
    /Tests:\s+.*?(\d+)\s+failed/,
    /(\d+) failed/,
    /(\d+) error[s]?/,
    /test result:.*?(\d+) failed/
  ]));

  const failureCount = firstMatch(text, [/(\d+) failed/]);
  if (failed === null && failureCount !== undefined) failed = num(failureCount);

  if (total === null && passed !== null && failed !== null) total = passed + failed;

  const summary = failed !== null && failed > 0
    ? `${failed} falha(s)${passed !== null ? ` · ${passed} passou` : ""}${total !== null ? ` · ${total} total` : ""}`
    : passed !== null
      ? `${passed} teste(s) passaram`
      : failures.size > 0
        ? `${failures.size} falha(s) detectada(s)`
        : "sem resumo de testes na saída";

  return {
    total,
    passed,
    failed,
    failures: [...failures].slice(0, 20),
    summary
  };
}
