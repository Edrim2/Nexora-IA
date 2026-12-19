import type { CommandRunner } from "./types.ts";
import { planVerification, type VerificationCheck } from "./verificationPlan.ts";
import { runStaticChecks, type CheckFinding } from "./staticChecks.ts";
import { parseTestReport, type TestReport } from "./testReport.ts";

/**
 * Testador NEXORA: junta checagens estáticas (sem toolchain) com a execução
 * das verificações detectadas no projeto, e resume o que falhou com a saída real.
 */
export interface VerificationCheckResult {
  check: VerificationCheck;
  status: "ok" | "failed" | "not-authorized" | "unavailable";
  output: string;
  durationMs: number;
  report: TestReport;
}

export interface VerificationSummary {
  ok: boolean;
  staticFindings: CheckFinding[];
  checks: VerificationCheckResult[];
  failed: VerificationCheckResult[];
  text: string;
}

export interface VerifierOptions {
  cwd: string;
  authorized: boolean;
  timeoutMs?: number;
  maxChecks?: number;
  onProgress?: (update: { check: VerificationCheck; index: number; total: number }) => void;
}

const MAX_OUTPUT = 20000;

export class Verifier {
  private readonly runner: CommandRunner;
  private readonly options: VerifierOptions;

  constructor(runner: CommandRunner, options: VerifierOptions) {
    this.runner = runner;
    this.options = options;
  }

  plan(files: Record<string, string>): VerificationCheck[] {
    return planVerification(files).slice(0, this.options.maxChecks ?? 7);
  }

  async verify(
    files: Record<string, string>,
    checks: readonly VerificationCheck[] = this.plan(files)
  ): Promise<VerificationSummary> {
    const staticFindings = runStaticChecks(files);
    const results: VerificationCheckResult[] = [];

    for (let index = 0; index < checks.length; index++) {
      const check = checks[index];
      this.options.onProgress?.({ check, index, total: checks.length });

      const outcome = await this.runner.run(check.command, {
        cwd: this.options.cwd,
        authorized: this.options.authorized,
        timeoutMs: this.options.timeoutMs ?? 300000
      });

      const output = [outcome.stdout, outcome.stderr]
        .filter(Boolean)
        .join("\n")
        .slice(0, MAX_OUTPUT);

      const status: VerificationCheckResult["status"] =
        outcome.status === "not-authorized" ? "not-authorized" :
        outcome.status === "unavailable" ? "unavailable" :
        outcome.status === "ok" && (outcome.exitCode === 0 || outcome.exitCode === null) ? "ok" :
        "failed";

      results.push({
        check,
        status,
        output: outcome.reason && !output ? `${outcome.reason}` : output,
        durationMs: outcome.durationMs,
        report: parseTestReport(output)
      });
    }

    const failed = results.filter(result => result.status !== "ok");
    const ok = failed.length === 0 && staticFindings.every(finding => finding.severity !== "error");

    return {
      ok,
      staticFindings,
      checks: results,
      failed,
      text: summarize(staticFindings, results)
    };
  }
}

function summarize(findings: readonly CheckFinding[], results: readonly VerificationCheckResult[]): string {
  const lines: string[] = [];

  if (findings.length > 0) {
    lines.push(`Checagens estáticas: ${findings.length} achado(s)`);
    for (const finding of findings.slice(0, 12)) {
      lines.push(`- [${finding.severity}] ${finding.path}:${finding.line} ${finding.message}`);
    }
  } else {
    lines.push("Checagens estáticas: nenhum problema óbvio.");
  }

  for (const result of results) {
    lines.push(`- ${result.status === "ok" ? "OK" : "FALHOU"} · ${result.check.label} (${result.check.command}) · ${result.report.summary}`);
    if (result.status !== "ok") {
      const detail = result.output.trim().split("\n").slice(-25).join("\n");
      if (detail) lines.push(detail);
      for (const failure of result.report.failures.slice(0, 8)) {
        lines.push(`  ✖ ${failure}`);
      }
    }
  }

  return lines.join("\n");
}
