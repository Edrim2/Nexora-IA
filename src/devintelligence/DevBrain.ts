--- a/src/devintelligence/DevBrain.ts
+++ b/src/devintelligence/DevBrain.ts
@@ -16,6 +16,7 @@ import type {
   TestRunSummary,
   WorkspaceFs
 } from "./types.ts";
+import { explainError } from "./friendlyExplanation.ts";
@@ -314,7 +315,10 @@ export class DevBrain {
           });
 
           if (!proposal.applicable) {
-            needsHuman.push(`Erro em ${proposal.path || "local desconhecido"}: ${error.message}`);
+            const friendly = explainError(error);
+            needsHuman.push(
+              `Erro em ${proposal.path || "local desconhecido"}: ${error.message}. ${friendly.suggestion}`
+            );
             continue;
           }
@@ -342,7 +346,11 @@ export class DevBrain {
 
         if (mode === "dry-run" || mode === "propose") break;
         if (appliedInIteration === 0) {
-          notes.push("Nenhuma correção automática segura foi aplicada.");
+          const friendlySummaries = detected
+            .slice(0, 5)
+            .map(e => explainError(e).suggestion)
+            .join(" ");
+          notes.push(`Nenhuma correção automática segura foi aplicada. ${friendlySummaries}`.trim());
           break;
         }
       }
