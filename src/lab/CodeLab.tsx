import { useEffect, useMemo, useRef, useState } from "react";
import { Bug, Check, ChevronRight, Eraser, FastForward, FileCode2, Play, RefreshCw, Sparkles, Square, Wand2 } from "lucide-react";

import { generateWithAi } from "../ai/aiSettings.ts";
import { unifiedDiff } from "../devintelligence/index.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { runJavaScript, startStepSession, type StepSession, type StepSnapshot } from "./jsSandbox.ts";
import { buildStepProgram, type StepProgram } from "./stepProgram.ts";
import {
  LAB_LANGUAGES,
  buildDiagnosisPrompt,
  codeContext,
  detectLanguage,
  findErrorLine,
  formatRun,
  parseAiDiagnosis,
  type AiDiagnosis,
  type LabLanguage,
  type LabRun
} from "./codeLab.ts";

const CODE_KEY = "nexora.lab.code.v1";
const LANGUAGE_KEY = "nexora.lab.language.v1";

const EXAMPLES: Record<LabLanguage, string> = {
  javascript: `// Exemplo: soma de números
const numeros = [1, 2, 3, 4, 5];
const soma = numeros.reduce((total, n) => total + n, 0);
console.log("números:", numeros);
console.log("soma:", soma);
soma;`,
  shell: `# Exemplo no terminal Linux embutido
echo "Olá do Linux da NEXORA"
pwd
ls /workspace 2>/dev/null || true
uname -a`
};

export default function CodeLab() {
  const [language, setLanguage] = useState<LabLanguage>(() => {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    return saved === "shell" || saved === "javascript" ? saved : "javascript";
  });
  const [code, setCode] = useState(() => localStorage.getItem(CODE_KEY) ?? EXAMPLES.javascript);
  const [run, setRun] = useState<LabRun | null>(null);
  const [running, setRunning] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [diagnosis, setDiagnosis] = useState<AiDiagnosis | null>(null);
  const [aiError, setAiError] = useState("");
  const [note, setNote] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  // ---- passo a passo
  const [stepMode, setStepMode] = useState(false);
  const [stepping, setStepping] = useState(false);
  const [snapshot, setSnapshot] = useState<StepSnapshot | null>(null);
  const [stepLogs, setStepLogs] = useState<string[]>([]);
  const [stepError, setStepError] = useState("");
  const sessionRef = useRef<StepSession | null>(null);
  const programRef = useRef<StepProgram | null>(null);
  const stepLogsRef = useRef<string[]>([]);

  useEffect(() => {
    try { localStorage.setItem(CODE_KEY, code.slice(0, 200000)); } catch { /* noop */ }
  }, [code]);

  useEffect(() => {
    try { localStorage.setItem(LANGUAGE_KEY, language); } catch { /* noop */ }
  }, [language]);

  useEffect(() => () => { sessionRef.current?.stop(); }, []);

  const diff = useMemo(() => {
    if (!diagnosis?.fixedCode || diagnosis.fixedCode === code) return "";
    return unifiedDiff(code, diagnosis.fixedCode, { fromFile: "atual", toFile: "corrigido" });
  }, [diagnosis, code]);

  const errorLine = useMemo(() => {
    if (!run || run.ok || !run.error) return null;
    return findErrorLine(run.error);
  }, [run]);

  function resetStepState() {
    sessionRef.current?.stop();
    sessionRef.current = null;
    programRef.current = null;
    setStepping(false);
    setSnapshot(null);
    setStepLogs([]);
    setStepError("");
  }

  function startStepping() {
    resetStepState();
    const program = buildStepProgram(code);
    if (!program) {
      setRun({
        language,
        ok: false,
        output: "",
        error: "Passo a passo não suportado para este código (import/export ou vazio). Desligue o modo passo a passo para executar normalmente.",
        durationMs: 0,
        timedOut: false
      });
      return;
    }
    programRef.current = program;
    stepLogsRef.current = [];
    setRun(null);

    const session = startStepSession({
      program: program.source,
      onLog: line => {
        stepLogsRef.current = [...stepLogsRef.current, line];
        setStepLogs(stepLogsRef.current);
      },
      onStep: next => {
        setSnapshot(next);
        if (next.done) setStepping(false);
      },
      onDone: result => {
        setStepping(false);
        sessionRef.current = null;
        if (!result.ok && result.error) {
          setStepError(result.error);
          setRun({
            language: "javascript",
            ok: false,
            output: stepLogsRef.current.join("\n"),
            error: result.error,
            durationMs: 0,
            timedOut: false
          });
        } else {
          setRun({
            language: "javascript",
            ok: true,
            output: stepLogsRef.current.join("\n"),
            error: "",
            durationMs: 0,
            timedOut: false
          });
        }
      }
    });

    if (!session) {
      setRun({
        language,
        ok: false,
        output: "",
        error: "Sandbox passo a passo indisponível neste ambiente.",
        durationMs: 0,
        timedOut: false
      });
      return;
    }
    sessionRef.current = session;
    setStepping(true);
  }

  async function execute(): Promise<LabRun | null> {
    if (running || stepping) return null;
    setNote("");
    setDiagnosis(null);
    setAiError("");

    if (language === "javascript" && stepMode) {
      startStepping();
      return null;
    }

    setRunning(true);
    const started = Date.now();

    try {
      let result: LabRun;
      if (language === "javascript") {
        const js = await runJavaScript(code, { timeoutMs: 5000 });
        const output = [...js.logs, js.result ? `=> ${js.result}` : ""].filter(Boolean).join("\n");
        result = {
          language,
          ok: js.ok,
          output,
          error: js.error,
          durationMs: js.durationMs,
          timedOut: js.timedOut
        };
      } else {
        try {
          const output = await linuxVm.runCommand(code, { timeoutMs: 120000 });
          result = { language, ok: true, output, error: "", durationMs: Date.now() - started, timedOut: false };
        } catch (error) {
          result = {
            language,
            ok: false,
            output: "",
            error: error instanceof Error ? error.message : String(error),
            durationMs: Date.now() - started,
            timedOut: false
          };
        }
      }
      setRun(result);
      return result;
    } finally {
      setRunning(false);
    }
  }

  async function askAiFix(target: LabRun | null = run) {
    if (aiBusy) return;
    setAiBusy(true);
    setAiError("");
    setDiagnosis(null);
    try {
      const response = await generateWithAi(
        buildDiagnosisPrompt({
          code,
          language,
          output: target?.output ?? "",
          error: target?.error ?? ""
        }),
        {
          maxTokens: 1500,
          temperature: 0.2,
          systemPrompt:
            "Você é a NEXORA, engenheira de software. Explique o problema em português, " +
            "de forma direta, e devolva o código COMPLETO corrigido em um único bloco de código. " +
            "Não invente bibliotecas que não existam. Se o código estiver correto, diga isso e repita o código."
        }
      );
      setDiagnosis(parseAiDiagnosis(response.text));
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "Falha ao consultar a IA.");
    } finally {
      setAiBusy(false);
    }
  }

  async function applyFix(rerun: boolean) {
    const fixed = diagnosis?.fixedCode;
    if (!fixed) return;
    resetStepState();
    setCode(fixed);
    setDiagnosis(null);
    setNote("Correção aplicada no editor.");
    if (rerun) {
      setTimeout(() => { void executeWith(fixed); }, 0);
    }
  }

  async function executeWith(nextCode: string) {
    if (language === "javascript") {
      const js = await runJavaScript(nextCode, { timeoutMs: 5000 });
      setRun({
        language,
        ok: js.ok,
        output: [...js.logs, js.result ? `=> ${js.result}` : ""].filter(Boolean).join("\n"),
        error: js.error,
        durationMs: js.durationMs,
        timedOut: js.timedOut
      });
      return;
    }
    const started = Date.now();
    try {
      const output = await linuxVm.runCommand(nextCode, { timeoutMs: 120000 });
      setRun({ language, ok: true, output, error: "", durationMs: Date.now() - started, timedOut: false });
    } catch (error) {
      setRun({
        language,
        ok: false,
        output: "",
        error: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - started,
        timedOut: false
      });
    }
  }

  async function loadFile(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const text = await file.text();
    resetStepState();
    setCode(text);
    setLanguage(detectLanguage(file.name));
    setRun(null);
    setDiagnosis(null);
    setNote(`Arquivo carregado: ${file.name}`);
  }

  const combined = run ? formatRun(run) : "";
  const stepOutput = stepLogs.join("\n");
  const currentStatement = snapshot && programRef.current && snapshot.index > 0
    ? programRef.current.statements[snapshot.index - 1]
    : null;

  return (
    <div className="lab">
      <div className="lab-hero">
        <div>
          <h2>Laboratório de <span>código</span></h2>
          <p>
            Execute um trecho, veja a saída real e deixe a NEXORA diagnosticar o erro,
            propor a correção em diff e rodar de novo. Nada é simulado.
          </p>
        </div>
        <span className="badge"><Bug size={12} /> depuração assistida</span>
      </div>

      <div className="lab-grid">
        <div className="panel lab-editor">
          <div className="panel-head">
            <b>Código</b>
            <div className="row">
              <select
                value={language}
                onChange={e => {
                  setLanguage(e.target.value as LabLanguage);
                  setRun(null);
                  setDiagnosis(null);
                  resetStepState();
                }}
              >
                {LAB_LANGUAGES.map(item => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
              <button className="small" onClick={() => fileRef.current?.click()} title="Carregar arquivo de texto">
                <FileCode2 size={12} /> Arquivo
              </button>
              <input
                ref={fileRef}
                type="file"
                hidden
                accept=".js,.mjs,.cjs,.json,.sh,.bash,.txt,.py,.ts"
                onChange={event => { void loadFile(event.target.files); event.target.value = ""; }}
              />
            </div>
          </div>

          <textarea
            className="lab-code"
            spellCheck={false}
            value={code}
            onChange={e => { setCode(e.target.value); }}
            aria-label="Código"
          />

          <div className="row">
            {stepping ? (
              <>
                <button className="primary small" onClick={() => sessionRef.current?.next()}>
                  <ChevronRight size={12} /> Próximo passo
                </button>
                <button className="small" onClick={() => sessionRef.current?.continueAll()}>
                  <FastForward size={12} /> Continuar
                </button>
                <button className="small" onClick={() => { sessionRef.current?.stop(); resetStepState(); }}>
                  <Square size={12} /> Parar
                </button>
              </>
            ) : (
              <button className="primary small" onClick={() => void execute()} disabled={running || !code.trim()}>
                <Play size={12} /> {running ? "Executando..." : "Executar"}
              </button>
            )}
            <button className="small" onClick={() => void askAiFix()} disabled={aiBusy || !code.trim()}>
              <Sparkles size={12} /> {aiBusy ? "Analisando..." : "Pedir correção à IA"}
            </button>
            <button className="small" onClick={() => { resetStepState(); setCode(EXAMPLES[language]); setRun(null); setDiagnosis(null); setNote(""); }}>
              <RefreshCw size={12} /> Exemplo
            </button>
            <button className="small" onClick={() => { resetStepState(); setCode(""); setRun(null); setDiagnosis(null); setNote(""); }}>
              <Eraser size={12} /> Limpar
            </button>
          </div>

          <div className="row">
            <label className="check">
              <input
                type="checkbox"
                checked={stepMode}
                disabled={language !== "javascript" || stepping}
                onChange={e => { setStepMode(e.target.checked); resetStepState(); }}
              />
              Passo a passo (experimental)
            </label>
            <span className="muted small">
              {LAB_LANGUAGES.find(item => item.id === language)?.hint}
            </span>
          </div>

          {note && <p className="ok-note">{note}</p>}

          {stepMode && (snapshot || stepError) && (
            <div className="step-panel">
              <div className="panel-head">
                <b>Execução passo a passo</b>
                {snapshot && <span className="muted small">passo {snapshot.index}{snapshot.done ? " · fim" : ""}</span>}
              </div>

              {currentStatement && (() => {
                const lines = code.split("\n");
                const first = Math.max(0, currentStatement.startLine - 2);
                const last = Math.min(lines.length, currentStatement.endLine + 1);
                return (
                  <div className="step-code">
                    {lines.slice(first, last).map((line, offset) => {
                      const number = first + offset + 1;
                      const active = number >= currentStatement.startLine && number <= currentStatement.endLine;
                      return (
                        <div key={number} className={`step-code-line ${active ? "active" : ""}`}>
                          <span className="step-code-number">{number}</span>
                          <span>{line || " "}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {snapshot && (
                <table className="var-table">
                  <thead><tr><th>Variável</th><th>Valor</th></tr></thead>
                  <tbody>
                    {Object.entries(snapshot.variables).length === 0 && (
                      <tr><td colSpan={2} className="muted">Nenhuma variável declarada ainda.</td></tr>
                    )}
                    {Object.entries(snapshot.variables).map(([name, value]) => (
                      <tr key={name}>
                        <td><code>{name}</code></td>
                        <td><code>{typeof value === "string" ? value : JSON.stringify(value)}</code></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {stepError && <p className="warn-note">{stepError}</p>}
              {stepOutput && <pre className="lab-console">{stepOutput}</pre>}
            </div>
          )}

          <div className="lab-output">
            <div className="lab-output-head">
              <b>Saída</b>
              {run && (
                <span className={run.ok ? "ok-note" : "warn-note"}>
                  {run.ok ? "sucesso" : run.timedOut ? "tempo esgotado" : "erro"} · {run.durationMs} ms
                </span>
              )}
            </div>
            <pre className={`lab-console ${run && !run.ok ? "has-error" : ""}`}>
              {combined || "Execute o código para ver a saída real."}
            </pre>
            {errorLine !== null && (
              <pre className="lab-context">{codeContext(code, errorLine)}</pre>
            )}
          </div>
        </div>

        <div className="panel lab-diagnosis">
          <div className="panel-head">
            <b>Diagnóstico da NEXORA</b>
            <Wand2 size={14} color="#7cf7d4" />
          </div>

          {aiError && <div className="chat-error" role="alert"><b>Erro</b><span>{aiError}</span></div>}

          {!diagnosis && !aiError && (
            <p className="muted small">
              Rode o código e peça uma correção: a NEXORA explica o problema e mostra o diff
              do que mudaria antes de você aplicar.
            </p>
          )}

          {diagnosis && (
            <>
              {diagnosis.explanation && (
                <div className="lab-explanation">{diagnosis.explanation}</div>
              )}

              {diff && <pre className="diff-view">{diff}</pre>}

              {diagnosis.fixedCode && (
                <div className="row">
                  <button className="primary small" onClick={() => void applyFix(true)}>
                    <Check size={12} /> Aplicar e executar
                  </button>
                  <button className="small" onClick={() => void applyFix(false)}>Só aplicar</button>
                  <button className="small" onClick={() => void askAiFix()}>Pedir outra</button>
                </div>
              )}

              {!diagnosis.fixedCode && (
                <p className="muted small">A IA não devolveu um bloco de código corrigido.</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
