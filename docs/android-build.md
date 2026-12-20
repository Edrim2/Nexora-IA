# Build Android (APK)

## Requisitos

- Node.js 20+
- JDK 17 (Temurin)
- Android SDK platform 34 + build-tools 34.0.0 (`ANDROID_HOME` / `ANDROID_SDK_ROOT`)
- Arquitetura React + TypeScript + Vite + Capacitor 6 preservada

## CI (`.github/workflows/android-apk.yml`)

1. checkout
2. Node 20 + cache npm
3. **JDK 17** (`actions/setup-java@v5`, Temurin) — Capacitor 6 + AGP 8.2.1 exigem 17
4. `npm ci || npm install`
5. `npm run typecheck`
6. `npm test`
7. `npm run build`
8. `npx cap add android`
9. `node scripts/prepare-android.mjs android .`
10. `npx cap sync android`
11. re-verify `node scripts/prepare-android.mjs android .`
12. ícone (`nexora-android-icon.zip`)
13. `./gradlew --no-daemon --stacktrace assembleDebug`
14. verifica `android/app/build/outputs/apk/debug/app-debug.apk`
15. upload artifact `NEXORA-AI-APK`

`permissions: contents: read`.

## `scripts/prepare-android.mjs`

Substitui `sed` frágil. Verifica e falha se:

- Kotlin (`kotlin-gradle-plugin:1.9.24`) não estiver no classpath;
- `apply plugin: 'kotlin-android'` não estiver aplicado;
- `MainActivity` não registrar `LocalAIPlugin.class`;
- `LocalAIPlugin.kt` não ter `@CapacitorPlugin(name = "LocalAI")`;
- contrato não ler `prompt` ou ainda ler `payload`;
- `INTERNET` ou `usesCleartextTraffic` (local `127.0.0.1`) ausentes;
- permissões desnecessárias (câmera, localização, contatos, áudio, SMS) estiverem presentes.

## Nativo

- `native/android/MainActivity.java` → `registerPlugin(LocalAIPlugin.class)` antes de `super.onCreate`.
- `native/android/LocalAIPlugin.kt` → Kotlin, `src/main/kotlin/br/com/edrim2/nexoraai`.
- `native/android/LocalAIContract.md` → contrato único.

## Sem servidor local

O APK **não embute** `llama.cpp` nem modelo. `LocalAI` reporta `available=false` se
`http://127.0.0.1:9931` não responder. Nada é simulado.

## Sem ambiente Android local

Sem JDK/Android SDK, o build não é possível localmente. **A aprovação só vale quando o GitHub Actions
terminar com sucesso.** Não há garantia de sucesso sem execução real do workflow.

## Release assinada (AAB)

Workflow: `.github/workflows/android-release.yml` (manual, `workflow_dispatch`).

Ele gera um **Android App Bundle assinado** (`app-release.aab`) para publicar na
Play Store. Configure os secrets em **Settings → Secrets and variables → Actions**:

| Secret | Conteúdo |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | keystore `.jks` em base64 (`base64 -w0 release.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | senha do keystore |
| `ANDROID_KEY_ALIAS` | alias da chave |
| `ANDROID_KEY_PASSWORD` | senha da chave |

Para criar o keystore (guarde-o com muito cuidado - sem ele não há atualização do app):

```bash
keytool -genkeypair -v -keystore release.jks -alias nexora \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 release.jks
```

O workflow usa a assinatura injetada do Gradle
(`-Pandroid.injected.signing.*`), sem alterar o `build.gradle` gerado.
