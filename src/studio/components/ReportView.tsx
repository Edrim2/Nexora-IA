/**
 * ReportView: exibe o relatório final da execução do agente DevBrain.
 */
import type { DevReport } from "../../devintelligence/types.ts";
import { explainError } from "../../devintelligence/friendlyExplanation.ts";

interface ReportViewProps {
  report: DevReport;
}

export default function ReportView(props: ReportViewProps) {
  const { report } = props;
  return (
    <div className="report">
      <h4>Relatório final</h4>
      <p>
        <b>status:</b> {report.status} &nbsp;·&nbsp;
        <b>iterações:</b> {report.iterations} &nbsp;·&nbsp;
        <b>{report.durationMs}ms</b> &nbsp;·&nbsp;
        <b>IA:</b> {report.aiAssisted ? "sim" : "não (determinístico)"} &nbsp;·&nbsp;
        <b>GitHub enviado:</b> {String(report.githubPushed)}
      </p>
      <p className="muted small">Objetivo: {report.goal}</p>
      {report.plan && (
        <>
          <h4>Plano</h4>
          <p className="muted small">{report.plan.summary}</p>
          <ol>{report.plan.steps.map((s) => <li key={s.id}>{s.title}</li>)}</ol>
        </>
      )}
      <h4>Passos ({report.steps.length})</h4>
      <div className="steps">{report.steps.map((s, i) => <div key={i}><code>{s.phase}</code> {s.message}</div>)}</div>
      <h4>Alterações ({report.changes.length})</h4>
      {report.changes.map((c) => (
        <div key={c.id}><code>{c.kind}</code> {c.path}{c.message ? ` · ${c.message}` : ""}</div>
      ))}
      <h4>Testes ({report.tests.length})</h4>
      {report.tests.map((t, i) => (
        <div key={i}>{t.status} · {t.passed}/{t.total} · {t.durationMs}ms</div>
      ))}
      {report.needsHuman.length > 0 && (
        <>
          <h4>Requer decisão humana</h4>
          <ul>{report.needsHuman.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </>
      )}
      {report.notes.length > 0 && (
        <>
          <h4>Notas</h4>
          <ul>{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </>
      )}
    </div>
  );
}
