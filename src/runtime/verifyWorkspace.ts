import { Verifier } from "../devintelligence/Verifier.ts";
import { planVerification } from "../devintelligence/verificationPlan.ts";
import { LocalAgentBridgeRunner } from "../devintelligence/TestRunner.ts";
import { appFetch } from "../app/capacitorFetch.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { LinuxVmCommandRunner } from "../studio/linuxVmRunner.ts";
import { DevCoreWorkspace } from "./devCoreWorkspace.ts";
import { webProjectIssueLines } from "../devintelligence/webProjectChecks.ts";

/**
 * Verifica o workspace atual: puxa os arquivos, detecta as checagens do
 * projeto e executa (Dev Core remoto se configurado, senão o Linux embutido).
 *
 * Quando o Dev Core está ativo, os arquivos vêm dele - não da VM embutida -
 * para que os testes rodem sobre o mesmo código que a missão escreveu.
 */
export interface WorkspaceVerification {
  ok: boolean;
  text: string;
  files: Record<string, string>;
  checks: number;
}

export async function verifyWorkspace(
  devCoreUrl = "",
  filesOverride?: Record<string, string>
): Promise<WorkspaceVerification> {
  const remote = devCoreUrl.trim();
  const files = filesOverride
    ?? (remote ? await new DevCoreWorkspace(remote, appFetch).pullFiles() : await linuxVm.pullFromVm());
  const checks = planVerification(files);
  // Projetos web puros (sem package.json) ainda têm checagem de referências
  // e sintaxe JS para não passar com arquivo quebrado.
  const webIssues = webProjectIssueLines(files, 12);

  if (checks.length === 0) {
    if (webIssues.length === 0) {
      return { ok: true, text: "Nenhuma verificação automática detectada.", files, checks: 0 };
    }
    return {
      ok: false,
      text: `A verificação automática encontrou problemas:\n${webIssues.join("\n")}`,
      files,
      checks: 0
    };
  }

  const runner = remote
    ? new LocalAgentBridgeRunner(remote, undefined, appFetch)
    : new LinuxVmCommandRunner();
  const verifier = new Verifier(runner, {
    cwd: remote ? "." : "/workspace",
    authorized: true,
    timeoutMs: 300000
  });

  const summary = await verifier.verify(files, checks);
  if (webIssues.length === 0) {
    return { ok: summary.ok, text: summary.text, files, checks: checks.length };
  }
  return {
    ok: false,
    text: `${summary.text}\n\nProblemas de arquivos web:\n${webIssues.join("\n")}`,
    files,
    checks: checks.length
  };
}
