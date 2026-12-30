/**
 * QuickActions: botões de ação rápida para o usuário não precisar digitar comandos.
 * Tarefas comuns do desenvolvedor iniciante, com um clique.
 */
import { useCallback, useState } from "react";
import { Play, RefreshCw, Download, GitBranch, GitCommit, Bug, Terminal, ShieldCheck, FolderGit2, Bot } from "lucide-react";
import { useDialog } from "../../app/dialogs.tsx";
import { DevBrain } from "../../devintelligence/DevBrain.ts";
import type { CommandRunner } from "../../devintelligence/types.ts";
import type { AgentState } from "../../devintelligence/DevBrain.ts";

interface QuickActionsProps {
  project: { name: string; files: Record<string, string>; updatedAt: number } | null;
  commandRunner: CommandRunner;
  running: boolean;
  agentState: AgentState;
  onStartAgent: (goal: string) => void;
  onRunTests: () => void;
  onImportRepo: () => void;
  onCreateBranch: () => void;
  brainRef: { current: DevBrain | null };
}

export default function QuickActions(props: QuickActionsProps) {
  const { project, commandRunner, running, agentState, onStartAgent, onRunTests, onImportRepo, onCreateBranch, brainRef } = props;
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  const dialog = useDialog();

  const runDiagnostic = useCallback(async () => {
    if (!project) return;
    const files = project.files;
    const issues: string[] = [];
    const hasPackageJson = "package.json" in files;
    const hasLockfile = "package-lock.json" in files || "yarn.lock" in files || "pnpm-lock.yaml" in files;
    const hasTsconfig = "tsconfig.json" in files;
    const testScripts = hasPackageJson ? (() => {
      try {
        const pkg = JSON.parse(files["package.json"]);
        return pkg.scripts?.test ? true : false;
      } catch { return false; }
    })() : false;

    if (!hasPackageJson) issues.push("ℹ️ Nenhum package.json detectado.");
    if (hasPackageJson && !hasLockfile) issues.push("⚠️ Sem lockfile de dependências.");
    if (!hasTsconfig) issues.push("ℹ️ Nenhum tsconfig.json detectado.");
    if (!testScripts) issues.push("ℹ️ Nenhum script de teste configurado.");
    if (issues.length === 0) issues.push("✅ Nenhum problema óbvio detectado na estrutura.");
    setDiagnostic(issues.join("\n"));
  }, [project]);

  const fixDetectedErrors = useCallback(() => {
    if (!project) return;
    onStartAgent("Corrigir todos os erros de compilação e testes detectados no projeto, aplicar alterações e gerar relatório final.");
  }, [project, onStartAgent]);

  return (
    <div className="quick-actions">
      <div className="panel-head">
        <Bot size={14} /> Ações Rápidas
      </div>

      <div className="actions-grid">
        <button
          className="action-btn primary"
          disabled={running || !project}
          onClick={() => fixDetectedErrors()}
          title="NEXORA analisa, corrige erros e gera relatório automaticamente"
        >
          <Bug size={14} /> Corrigir erros automaticamente
        </button>

        <button
          className="action-btn"
          disabled={running || !project || agentState !== "idle"}
          onClick={runDiagnostic}
          title="Verifica estrutura, dependências e possíveis problemas"
        >
          <ShieldCheck size={14} /> Diagnosticar projeto
        </button>

        <button
          className="action-btn"
          disabled={running || !project}
          onClick={onRunTests}
          title="Executa os comandos de teste autorizados do projeto"
        >
          <Terminal size={14} /> Rodar testes
        </button>

        <button
          className="action-btn"
          disabled={running || !project}
          onClick={onImportRepo}
          title="Importa arquivos de um repositório GitHub para este projeto"
        >
          <Download size={14} /> Importar do GitHub
        </button>

        <button
          className="action-btn"
          disabled={running || !project}
          onClick={onCreateBranch}
          title="Cria uma nova branch no repositório GitHub conectado"
        >
          <GitBranch size={14} /> Criar branch
        </button>

        <button
          className="action-btn"
          disabled={running || !project}
          onClick={() => {
            if (!project) return;
            onStartAgent("Criar um arquivo README.md com instruções claras de como instalar e usar este projeto.");
          }}
          title="Gera documentação automática para o projeto"
        >
          <FolderGit2 size={14} /> Gerar README
        </button>
      </div>

      {diagnostic && (
        <div className="diagnostic-box">
          <div className="panel-head"><ShieldCheck size={14} /> Diagnóstico</div>
          <pre className="diagnostic-text">{diagnostic}</pre>
          <button className="action-btn small" onClick={() => setDiagnostic(null)}>Fechar</button>
        </div>
      )}
    </div>
  );
}
