
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(
  new URL("../.github/workflows/android-apk.yml", import.meta.url),
  "utf8"
);

const prepare = readFileSync(
  new URL("../scripts/prepare-android.mjs", import.meta.url),
  "utf8"
);

const plugin = readFileSync(
  new URL("../native/android/LocalAIPlugin.kt", import.meta.url),
  "utf8"
);

const mainActivity = readFileSync(
  new URL("../native/android/MainActivity.java", import.meta.url),
  "utf8"
);

test("workflow Android revisado", () => {
  assert.match(workflow, /java-version:\s*"17"/);
  assert.match(workflow, /distribution:\s*temurin/);
  assert.match(workflow, /node-version:\s*20/);

  // Dependências e testes
  assert.ok(workflow.includes("npm ci || npm install"));
  assert.ok(workflow.includes("npm run typecheck"));
  assert.ok(workflow.includes("npx tsx --test tests/*.test.ts"));
  assert.ok(workflow.includes("npx tsx --test agent/test/*.test.ts"));
  assert.ok(workflow.includes("npm run build"));

  // Capacitor e integração nativa
  assert.ok(workflow.includes("npx cap add android"));
  assert.ok(workflow.includes("scripts/prepare-android.mjs"));
  assert.ok(workflow.includes("npx cap sync android"));

  assert.ok(
    /kotlin-android/.test(prepare) ||
    /kotlin-gradle-plugin/.test(prepare)
  );

  // Permissões: contents: write é necessário para o passo final publicar o
  // APK na release quando a tag V* é enviada (usa só secrets.GITHUB_TOKEN).
  assert.match(
    workflow,
    /permissions:\s*\n\s*contents: write/
  );

  // O token com escrita só pode ser usado no passo de publicação da release.
  assert.ok(workflow.includes("if: ${{ github.ref_type == 'tag' }}"));
  assert.ok(!/actions: write|packages: write|id-token: write/.test(workflow));

  // APK
  assert.ok(workflow.includes("assembleDebug"));
  assert.ok(workflow.includes("app-debug.apk"));
  assert.ok(workflow.includes("actions/upload-artifact@v4"));
  assert.ok(workflow.includes("if-no-files-found: error"));
  assert.match(workflow, /name:\s*Verify APK/);

  // Não usar comandos frágeis
  assert.ok(!/\bsed -i\b/.test(workflow));
});

test("plugin nativo registrado e Kotlin", () => {
  assert.ok(
    mainActivity.includes("registerPlugin(LocalAIPlugin.class)")
  );

  assert.ok(mainActivity.includes("super.onCreate"));

  assert.ok(
    plugin.includes('@CapacitorPlugin(name = "LocalAI")')
  );

  assert.ok(plugin.includes("package br.com.edrim2.nexoraai"));
});

test("contrato único no Kotlin", () => {
  assert.ok(plugin.includes('CONTRACT_VERSION = "1.0.0"'));
  assert.ok(plugin.includes('optString("prompt"'));
  assert.ok(!/optString\("payload"|getString\("payload"/.test(plugin));
  assert.ok(plugin.includes("history"));
  assert.ok(plugin.includes("VALID_ROLES"));
  assert.ok(plugin.includes("MAX_PROMPT_CHARS = 32000"));
  assert.ok(plugin.includes("chat_template_kwargs"));

  assert.ok(!plugin.includes('"Qwen3 1.7B"'));
});

test("permissões Android mínimas", () => {
  assert.ok(prepare.includes("android.permission.INTERNET"));
  assert.ok(prepare.includes("usesCleartextTraffic"));

  for (const permission of [
    "CAMERA",
    "ACCESS_FINE_LOCATION",
    "READ_CONTACTS",
    "RECORD_AUDIO",
    "READ_SMS"
  ]) {
    assert.ok(
      prepare.includes(permission),
      `Verificação de ${permission}`
    );
  }
});
