import { Verifier } from "../devintelligence/Verifier.ts";
import { planVerification } from "../devintelligence/verificationPlan.ts";
import { LocalAgentBridgeRunner } from "../devintelligence/TestRunner.ts";
import { appFetch } from "../app/capacitorFetch.ts";
import { linuxVm } from "../studio/linuxVm.ts";
import { LinuxVmCommandRunner } from "../studio/linuxVmRunner.ts";

/**
 * Verifica o workspace atual da VM: puxa os arquivos, detecta as checagens do
 * projeto e executa (Dev Core remoto se configurado, senão o Linux embutido).
 */
export interface WorkspaceVerification {
  ok: boolean;
  text: string;
  files: Record<string, string>;
  checks: number;
}

export async function verifyWorkspace(devCoreUrl = ""): Promise<WorkspaceVerification> {
  const files = await linuxVm.pullFromVm();
  const checks = planVerification(files);

  if (checks.length === 0) {
    return { ok: true, text: "Nenhuma verificação automática detectada.", files, checks: 0 };
  }

  const remote = devCoreUrl.trim();
  const runner = remote
    ? new LocalAgentBridgeRunner(remote, undefined, appFetch)
    : new LinuxVmCommandRunner();
  const verifier = new Verifier(runner, {
    cwd: remote ? "." : "/workspace",
    authorized: true,
    timeoutMs: 300000
  });

  const summary = await verifier.verify(files, checks);
  return { ok: summary.ok, text: summary.text, files, checks: checks.length };
}
