# Como dar push — NEXORA AI

Este guia explica, passo a passo, como enviar alterações da branch `feature/nexora-desktop-electron` para o GitHub, de forma segura e seguindo as regras do projeto. Foi escrito para que qualquer IA (ou pessoa) possa seguir sem dúvidas.

---

## Regras do projeto (não quebrar estas)

1. **Só modifique a branch existente `feature/nexora-desktop-electron`.**
   - Nunca crie novas branches.
2. **Nunca colar ou enviar tokens, senhas ou chaves privadas no chat.**
   - O token do GitHub fica só no dispositivo/local, nunca no chat.
3. **Cada release deve ter a mesma versão em 3 arquivos:**
   - `package.json` → `"version": "X.Y.Z"`
   - `src/runtime/updateCheck.ts` → `export const APP_VERSION = "X.Y.Z";`
   - `version.json` → `"version": "X.Y.Z"`
4. **Sem placeholders ("em breve").** Cada feature deve funcionar ponta a ponta com teste antes do release.
5. **Fluxo de release:** push da tag `V*` → os workflows do GitHub Actions buildam e anexam artefatos na GitHub Release.
6. **AAB Android assinado segue bloqueado** por secrets ausentes (só o usuário pode adicionar).

---

## Passo a passo para dar push

### 1. Verificar a branch atual

```bash
cd /root/projects/Nexora-IA
git branch --show-current
```

Deve retornar: `feature/nexora-desktop-electron`

Se não estiver nessa branch, não prossiga. Não crie outra branch.

### 2. Verificar o status dos arquivos

```bash
git status
```

Você vai ver arquivos modificados (vermelho) e possivelmente arquivos novos não rastreados (azul/branco).

### 3. Adicionar os arquivos ao staging

Adicione todos os arquivos que foram alterados ou criados:

```bash
git add <caminho-do-arquivo>
```

Exemplo para vários arquivos de uma vez:

```bash
git add package.json src/runtime/updateCheck.ts version.json src/style.css
```

Ou todos de uma vez (use com cuidado):

```bash
git add .
```

### 4. Commitar as alterações

```bash
git commit -m "tipo(escopo): descrição curta da alteração"

# Exemplo:
git commit -m "feat(ui): atualiza interface do chat e tela inicial"
```

Formatos recomendados para o tipo:
- `feat:` nova funcionalidade
- `fix:` correção de bug
- `chore:` tarefa de manutenção
- `docs:` documentação

### 5. Atualizar a versão (se for release)

Se estiver fazendo uma release, confirme que a versão está igual nos 3 arquivos:

```bash
grep '"version"' package.json
grep 'APP_VERSION' src/runtime/updateCheck.ts
grep '"version"' version.json
```

Todos devem ter a mesma versão (ex: `1.0.53`).

Atualize também o `version.json` com as notas da release.

### 6. Criar a tag de versão (apenas para release)

```bash
git tag V1.0.53
```

Substitua `V1.0.53` pela versão correta.

### 7. Enviar a branch para o GitHub

```bash
git push origin feature/nexora-desktop-electron
```

### 8. Enviar a tag para o GitHub (apenas para release)

```bash
git push origin V1.0.53
```

Assim que a tag `V*` é pushada, os **GitHub Actions** disparam automaticamente, buildam o projeto e anexam os artefatos na GitHub Release.

---

## Se o push for rejeitado (conflito com o remoto)

Às vezes o GitHub tem commits que você não tem localmente. O push será rejeitado com uma mensagem tipo:

```
! [rejected] feature/nexora-desktop-electron -> feature/nexora-desktop-electron (fetch first)
```

### O que fazer:

**Passo A:** Atualizar o histórico local com base no remoto (rebase):

```bash
git pull --rebase origin feature/nexora-desktop-electron
```

**Passo B:** Se houver conflitos de merge, o Git vai parar. Resolva manualmente:

```bash
# Ver quais arquivos estão em conflito
git status

# Abra cada arquivo conflitante, remova os marcadores <<<<<<< ======= >>>>>>>
# e deixe o código correto

# Após corrigir cada arquivo:
git add <arquivo-corrigido>

# Continue o rebase
git rebase --continue
```

**Passo C:** Tentar o push novamente:

```bash
git push origin feature/nexora-desktop-electron
```

Se ainda falhar com "stale info", atualize as informações do remoto:

```bash
git fetch origin
git push origin feature/nexora-desktop-electron --force-with-lease
```

Use `--force-with-lease` somente se tiver certeza do que está fazendo.

---

## Verificação final antes de considerar concluído

```bash
# 1. Typecheck sem erros
npm run typecheck

# 2. Todos os testes passando
node --test tests/*.test.ts

# 3. Git limpo (sem alterações pendentes)
git status

# 4. Branch e tag sincronizadas com o remoto
git rev-parse HEAD
git ls-remote origin feature/nexora-desktop-electron | awk '{print $1}'
git ls-remote origin --tags | grep V1.0.53
```

Os dois hashes (local e remoto) devem ser iguais.

---

## Onde acompanhar a release

Após o push da tag, acesse:

- **Ações do GitHub:** https://github.com/Edrim2/Nexora-IA/actions
- **Releases:** https://github.com/Edrim2/Nexora-IA/releases

---

## Resumo dos comandos mais usados

| Comando | Para quê |
|---------|----------|
| `git branch --show-current` | Ver branch atual |
| `git status` | Ver arquivos alterados |
| `git add <arquivo>` | Preparar arquivo para commit |
| `git commit -m "msg"` | Gravar alterações localmente |
| `git tag V1.0.53` | Criar tag de versão |
| `git push origin feature/nexora-desktop-electron` | Enviar branch para o GitHub |
| `git push origin V1.0.53` | Enviar tag (dispara release automática) |
| `git pull --rebase origin feature/nexora-desktop-electron` | Atualizar local com base no remoto |
| `npm run typecheck` | Verificar erros de TypeScript |
| `node --test tests/*.test.ts` | Rodar testes |

---

**Lembre-se:** nunca compartilhe tokens ou chaves privadas. O fluxo acima funciona apenas com autenticação SSH ou token já configurado no dispositivo.
