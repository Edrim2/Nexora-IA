# NEXORA DEV INTELLIGENCE

Sistema de desenvolvimento autônomo assistido, integrado ao NEXORA AI.

## Módulos

| Módulo | Arquivo | Responsabilidade |
| --- | --- | --- |
| **DevBrain** | `src/devintelligence/DevBrain.ts` | Coordenação: analisar → planejar → modificar → testar autorizado → analisar → corrigir → repetir → relatório. Controle `start/pause/resume/stop`. |
| **RepoAnalyzer** | `src/devintelligence/RepoAnalyzer.ts` | Análise real de estrutura, linguagens, manifestos, scripts, comandos, entry points, TODOs, possíveis segredos. Nada é inventado. |
| **CodeWriter** | `src/devintelligence/CodeWriter.ts` | Criação/edição de código, busca exata ou por faixa de linhas, rename/delete, diff unificado, `before`/`after`, `undoLast`, `dryRun`. |
| **Debugger** | `src/devintelligence/Debugger.ts` | Identificação de erros TypeScript, Kotlin, Java, Gradle, Android, npm, Node, módulo, sintaxe, testes. Sem inventar arquivo/linha. |
| **AutoFix** | `src/devintelligence/AutoFix.ts` | Preparação de correções. Determinístico (ex.: remover import não utilizado TS6133, normalizar quebras de linha) + fallback por IA **validada** + `human`. `applyFix` exige `authorized: true`. |
| **TestRunner** | `src/devintelligence/TestRunner.ts` | Testes autorizados. Porta `CommandRunner`, allowlist/denylist, bloqueio de encadeamento, timeout, truncamento. Sem executor → `unavailable`, nunca simula. |
| **GitHubConnector** | `src/devintelligence/GitHubConnector.ts` | GitHub REST v3. Listar repos, ler arquivos, estrutura, criar branch, preparar commit, diff, **envio autorizado**. |
| **ProjectMemory** | `src/devintelligence/ProjectMemory.ts` | Memória persistente por projeto. **Nunca grava segredos.** |

Código puro reutilizável, sem dependência de Capacitor, sem serviço pago.

## Portas (extensibilidade)

- `WorkspaceFs` — `MemoryWorkspace`, `NodeWorkspaceFs`, (app) armazenamento local.
- `CommandRunner` — `UnavailableCommandRunner`, `LocalAgentBridgeRunner`, `NodeCommandRunner`.
- `CodeAssistant` — motor de IA para plano/correção. **Opcional**: sem ele, `aiAssisted=false`.
- `HttpClient` — `FetchHttpClient`.
- `MemoryStore` — `MemoryMemoryStore`, `LocalStorageMemoryStore`, `JsonFileMemoryStore`.

O motor de IA padrão é **local** (`llama.cpp`), gratuito. Nenhum provedor pago embutido.
Ver `src/ai/ProviderRegistry.ts`.

## Ciclo

```
analisar -> planejar -> modificar -> executar testes autorizados ->
analisar resultados -> corrigir -> repetir -> relatório final (DevReport)
```

`DevReport.githubPushed` é sempre `false`.

### Autorização

- **Testes/builds**: `authorizeTests: true` + allowlist (`DEFAULT_TEST_POLICY`). Padrão `false`.
- **Aplicar correção**: `applyFix(..., { authorized: true })`; `mode: "apply" | "propose" | "dry-run"`.
- **Enviar ao GitHub**: **nada é enviado sem autorização explícita.**
  `GitHubConnector.push(prepared, { authorized: true })`. Sem `authorized` → `AuthorizationRequiredError`, sem rede.
  `prepareCommit` nunca envia. `createBranch` só cria branch.
- **Token GitHub**: fornecido pelo usuário, em memória, `tokenProvider`. Nunca em código, logs, memória de projeto ou repo.
  `clearToken()`. `redactSecrets`. Permissões mínimas (`MINIMUM_TOKEN_PERMISSIONS`).

## Garantias de segurança de caminho

`normalizePath`, bloqueio de `..`, `.git`, `.env`, `.ssh`, escrita bloqueada, `isInsideRoot`,
`NodeWorkspaceFs` resolve + bloqueia symlink escapando. `NodeCommandRunner` `shell:false`, `cwd` confinado,
env sensível não repassado.

## Nexora Dev Core local (executor)

No app web/Android não há shell. `nexora-dev-core` (`agent/src/serve.ts`) expõe ponte HTTP **127.0.0.1**:

```
node agent/src/serve.ts <workspaceRoot> 9932
GET  /health
POST /run { command, cwd, timeoutMs, authorized }
```

`LocalAgentBridgeRunner` conversa com essa ponte. Sem ela, `unavailable`.

## CLI

```
node agent/src/cli.ts analyze <dir>
node agent/src/cli.ts run "objetivo" <dir> [--authorize] [--mode=apply|propose|dry-run] [--max-iterations=3]
node agent/src/cli.ts test <dir> [--authorize]
node agent/src/serve.ts <dir> 9932
```

`--authorize` é obrigatório para executar qualquer comando. Nada é enviado ao GitHub.

## Honestidade

Sem motor local (`llama.cpp`) não há geração de IA. Sem executor não há testes executados.
`aiAssisted`, `status`, `needsHuman`, `notes`, `githubPushed` refletem o que realmente aconteceu.
