# GitHub Connector — segurança

## Token

- Token **fornecido pelo usuário** (fine-grained PAT recomendado).
- Mantido **apenas em memória** (`tokenProvider`).
- **Nunca** gravado em código, repositório, logs, memória de projeto, backups ou `.env` commitado.
- `clearToken()`.
- `redactSecrets()` aplicado a mensagens de erro e logs.
- Nunca incluído em URL nem em corpo; só no header `Authorization: Bearer`.
- `.gitignore` inclui `.env*`.
- Scanner de segredos (`scanTextForSecrets`) bloqueia commits com chaves privadas e `.env`.

## Permissões mínimas

Leitura:

```json
{ "Metadata": "read", "Contents": "read" }
```

Envio autorizado (somente quando o usuário autoriza explicitamente):

```json
{ "Metadata": "read", "Contents": "read and write" }
```

Não são solicitadas permissões de admin, Actions, workflows, packages, secrets, security, nem `repo` amplo em OAuth clássico.

## Nenhuma alteração é enviada sem autorização explícita

- `prepareCommit()` **não envia**; devolve payload + `diff` + `requiresAuthorization: true`.
- `push()` exige `authorized: true` **no momento da chamada**. Sem isso → `AuthorizationRequiredError`, **nenhuma requisição de rede**.
- `createBranch()` cria branch, não commit.
- Fast-forward apenas: `force: false`. Sem rewrite de histórico.
- Nada é enviado automaticamente pelo agente DevBrain. `DevReport.githubPushed === false`.
