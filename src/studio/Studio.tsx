--- a/src/studio/Studio.tsx
+++ b/src/studio/Studio.tsx
@@ -7,6 +7,7 @@ import {
 
 import { generateWithAi, getAiCore } from "../ai/aiSettings.ts";
 import { useDialog } from "../app/dialogs.tsx";
+import { explainError } from "../devintelligence/friendlyExplanation.ts";
 import { appFetch } from "../app/capacitorFetch.ts";
@@ -21,12 +22,16 @@ import {
   applyPushedRemoteFile, buildFileCommitChanges, defaultCommitMessage,
   filterRemoteFiles, hasRemoteChanges, type RemoteFileEdit, type RemoteTreeEntry
 } from "../devintelligence/githubFileEdit.ts";
+import { buildPullRequestPayload } from "../devintelligence/autonomousHelper.ts";
 import type { AgentState } from "../devintelligence/DevBrain.ts";
@@ -93,6 +98,7 @@ export default function Studio() {
   const [remoteTree, setRemoteTree] = useState<RemoteTreeEntry[]>([]);
   const [remoteQuery, setRemoteQuery] = useState("");
   const [remoteFile, setRemoteFile] = useState<RemoteFileEdit | null>(null);
+  const [prResult, setPrResult] = useState<{ htmlUrl: string; number: number } | null>(null);
@@ -346,6 +352,33 @@ export default function Studio() {
     });
   }
 
+  async function ghCreatePullRequest() {
+    if (!prepared) return;
+    if (!ghAuthorized) { setGhError("Marque a autorização explícita antes de abrir o Pull Request."); return; }
+    await gh(async () => {
+      const summary = report?.goal ?? prepared.message;
+      const changesDesc = prepared.files.map(f => `- ${f.path}`).join("\n");
+      const payload = buildPullRequestPayload(
+        ghOwner, ghRepo, prepared.branch, summary,
+        `Alterações propostas pela NEXORA AI:\n\n${changesDesc}\n\nRevise o diff antes de fazer o merge.`,
+        ghBranch
+      );
+      const pr = await connector.createPullRequest({
+        owner: payload.owner,
+        repo: payload.repo,
+        title: payload.title,
+        head: payload.branch,
+        base: payload.baseBranch,
+        body: payload.body,
+        draft: false
+      });
+      setPrResult({ htmlUrl: pr.htmlUrl ?? "", number: pr.number });
+      setPrepared(null);
+      setPreparedSource("local");
+      setGhAuthorized(false);
+    });
+  }
+
   async function ghLoadTree() {
@@ -514,13 +547,24 @@ export default function Studio() {
 
       {tab === "agent" && (
         <div className="panel">
+          <QuickActions
+            project={project}
+            commandRunner={commandRunner}
+            running={running}
+            agentState={agentState}
+            onStartAgent={(g) => { setGoal(g); runAgent(); }}
+            onRunTests={runTests}
+            onImportRepo={ghImportRepo}
+            onCreateBranch={ghCreateBranch}
+            brainRef={brainRef}
+          />
           <div className="panel-head"><b>Controle de execução do agente</b><Circle size={12} className={agentState === "running" ? "dot-running" : "dot-idle"} /></div>
           <p className="muted small">
             DevBrain analisa, planeja, modifica, executa testes autorizados, corrige e repete.
             <b> Nada é enviado ao GitHub.</b> Estado: <code>{agentState}</code>
           </p>
           <textarea className="input" rows={3} value={goal} onChange={e => setGoal(e.target.value)}
-            placeholder="Objetivo, ex.: corrigir erros de TypeScript e rodar os testes" />
+            placeholder="Objetivo personalizado (opcional), ex.: corrigir erros de TypeScript e rodar os testes" />
@@ -723,11 +767,13 @@ export default function Studio() {
               <label className="check"><input type="checkbox" checked={ghAuthorized} onChange={e => setGhAuthorized(e.target.checked)} />
                 Autorizo explicitamente enviar este commit para <code>{prepared.owner}/{prepared.repo}@{prepared.branch}</code></label>
               <button className="danger" disabled={!ghAuthorized || ghBusy} onClick={ghPush}>Enviar commit autorizado</button>
+              <button className="primary" disabled={!ghAuthorized || ghBusy || !pushResult} onClick={ghCreatePullRequest}>Abrir Pull Request no GitHub</button>
             </div>
           )}
 
           {ghError && <div className="chat-error" role="alert"><b>GitHub</b><span>{ghError}</span></div>}
           {pushResult && <p className="ok-note">{pushResult}</p>}
+          {prResult && <p className="ok-note">Pull Request aberto: #{prResult.number} · <a href={prResult.htmlUrl} target="_blank" rel="noopener noreferrer">Ver no GitHub</a></p>}
         </div>
       )}
@@ -790,47 +836,6 @@ function Stat(props: { label: string; value: string }) {
   return <div className="stat"><span>{props.label}</span><b>{props.value}</b></div>;
 }
 
-function TestsView(props: { summary: TestRunSummary }) {
-  ... (removido; agora em src/studio/components/TestsView.tsx)
-}
-
-function ReportView(props: { report: DevReport }) {
-  ... (removido; agora em src/studio/components/ReportView.tsx)
-}
-
 function downloadJson(filename: string, content: string): void {
