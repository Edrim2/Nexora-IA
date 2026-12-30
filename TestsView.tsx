/**
 * TestsView: exibe o resumo de testes com explicações amigáveis de erros.
 */
import type { TestRunSummary, DetectedError } from "../../devintelligence/types.ts";
import { explainError } from "../../devintelligence/friendlyExplanation.ts";

interface TestsViewProps {
  summary: TestRunSummary;
}

export default function TestsView(props: TestsViewProps) {
  const { summary } = props;
  return (
    <div>
      <p className={summary.status === "ok" ? "ok-note" : "warn-note"}>
        status: {summary.status} · {summary.passed} ok · {summary.failed} falha(s) · {summary.total} total · {summary.durationMs}ms
      </p>
      {summary.results.map((r, i) => (
        <div key={i} className="test-row">
          <div>
            <code>{r.plan.command}</code>
            <small className="muted">({r.result.status}{r.result.exitCode !== null ? ` exit ${r.result.exitCode}` : ""})</small>
            {r.result.reason && <small className="muted"> · {r.result.reason}</small>}
          </div>
          {r.errors.length > 0 && (
            <ul>
              {r.errors.slice(0, 6).map((e: DetectedError, j: number) => {
                const friendly = explainError(e);
                return (
                  <li key={j}>
                    <strong>{friendly.title}</strong> <small className="muted">({e.kind}</small>)
                    <div className="muted small">{friendly.explanation}</div>
                    <div className="small ok-note">{friendly.suggestion}</div>
                  </li>
                );
              })}
            </ul>
          )}
          {(r.result.stdout || r.result.stderr) && (
            <pre className="diff-view">{`${r.result.stdout}\n${r.result.stderr}`.trim().slice(-1500)}</pre>
          )}
        </div>
      ))}
    </div>
  );
}
