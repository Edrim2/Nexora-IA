import { useEffect, useMemo, useRef, useState } from "react";
import { Bug, Check, Eraser, FileCode2, Play, RefreshCw, Sparkles, Wand2 } from "lucide-react";

import { generateWithAi } from "../ai/aiSettings.ts";
import { unifiedDiff } from "../devintelligence/index.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { runJavaScript } from "./jsSandbox.ts";
import {
  LAB_LANGUAGES,
  buildDiagnosisPrompt,
  detectLanguage,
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

  useEffect(() => {
    try { localStorage.setItem(CODE_KEY, code.slice(0, 200000)); } catch { /* noop */ }
  }, [code]);

  useEffect(() => {
    try { localStorage.setItem(LANGUAGE_KEY, language); } catch { /* noop */ }
  }, [language]);

  const diff = useMemo(() => {
    if (!diagnosis?.fixedCode || diagnosis.fixedCode === code) return "";
    return unifiedDiff(code, diagnosis.fixedCode, { fromFile: "atual", toFile: "corrigido" });
  }, [diagnosis, code]);

  async function execute(): Promise<LabRun | null> {
    if (running) return null;
    setRunning(true);
    setNote("");
    setDiagnosis(null);
    setAiError("");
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
          result = {
            language,
            ok: true,
            output,
            error: "",
            durationMs: Date.now() - started,
            timedOut: false
          };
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
    setCode(fixed);
    setDiagnosis(null);
    setNote("Correção aplicada no editor.");
    if (rerun) {
      // Executa logo após o estado atualizar.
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
    setCode(text);
    setLanguage(detectLanguage(file.name));
    setRun(null);
    setDiagnosis(null);
    setNote(`Arquivo carregado: ${file.name}`);
  }

  const combined = run ? formatRun(run) : "";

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
              <select value={language} onChange={e => { setLanguage(e.target.value as LabLanguage); setRun(null); setDiagnosis(null); }}>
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
            onChange={e => setCode(e.target.value)}
            aria-label="Código"
          />

          <div className="row">
            <button className="primary small" onClick={() => void execute()} disabled={running || !code.trim()}>
              <Play size={12} /> {running ? "Executando..." : "Executar"}
            </button>
            <button className="small" onClick={() => void askAiFix()} disabled={aiBusy || !code.trim()}>
              <Sparkles size={12} /> {aiBusy ? "Analisando..." : "Pedir correção à IA"}
            </button>
            <button className="small" onClick={() => { setCode(EXAMPLES[language]); setRun(null); setDiagnosis(null); setNote(""); }}>
              <RefreshCw size={12} /> Exemplo
            </button>
            <button className="small" onClick={() => { setCode(""); setRun(null); setDiagnosis(null); setNote(""); }}>
              <Eraser size={12} /> Limpar
            </button>
          </div>

          <p className="muted small">
            {LAB_LANGUAGES.find(item => item.id === language)?.hint}. O código roda isolado e com limite de tempo.
          </p>

          {note && <p className="ok-note">{note}</p>}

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

              {diff && (
                <pre className="diff-view">{diff}</pre>
              )}

              {diagnosis.fixedCode && (
                <div className="row">
                  <button className="primary small" onClick={() => void applyFix(true)}>
                    <Check size={12} /> Aplicar e executar
                  </button>
                  <button className="small" onClick={() => void applyFix(false)}>
                    Só aplicar
                  </button>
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
