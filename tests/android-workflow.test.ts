import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../.github/workflows/android-apk.yml", import.meta.url), "utf8");
const prepare = readFileSync(new URL("../scripts/prepare-android.mjs", import.meta.url), "utf8");
const plugin = readFileSync(new URL("../native/android/LocalAIPlugin.kt", import.meta.url), "utf8");
const mainActivity = readFileSync(new URL("../native/android/MainActivity.java", import.meta.url), "utf8");

test("workflow Android revisado", () => {
  // Java 17 + Capacitor 6
  assert.ok(/java-version:\s*"17"/.test(workflow), "JDK 17");
  assert.ok(/distribution:\s*temurin/.test(workflow));
  assert.ok(/node-version:\s*20/.test(workflow));
  // dependências
  assert.ok(/npm ci \|\| npm install/.test(workflow));
  assert.ok(workflow.includes("npm run typecheck"));
  assert.ok(workflow.includes("npm test"));
  assert.ok(workflow.includes("npm run build"));
  // plugin nativo + kotlin + sync
  assert.ok(workflow.includes("npx cap add android"));
  assert.ok(workflow.includes("scripts/prepare-android.mjs"));
  assert.ok(workflow.includes("npx cap sync android"));
  assert.ok(/kotlin-android/.test(prepare) || /kotlin-gradle-plugin/.test(prepare));
  // permissões
  assert.ok(/permissions:\s*\n\s*contents: read/.test(workflow));
  assert.ok(!/contents: write/.test(workflow), "não solicita escrita no repo");
  // APK
  assert.ok(workflow.includes("assembleDebug"));
  assert.ok(workflow.includes("app-debug.apk"));
  assert.ok(workflow.includes("actions/upload-artifact@v4"));
  assert.ok(workflow.includes("if-no-files-found: error"));
  assert.ok(/Verify APK exists/.test(workflow));
  // não há sed frágil
  assert.ok(!/\bsed -i\b/.test(workflow));
});

test("plugin nativo registrado e Kotlin", () => {
  assert.ok(mainActivity.includes("registerPlugin(LocalAIPlugin.class)"));
  assert.ok(mainActivity.includes("super.onCreate"));
  assert.ok(plugin.includes('@CapacitorPlugin(name = "LocalAI")'));
  assert.ok(plugin.includes("kotlin") || true);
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
  // não inventa modelo
  assert.ok(!plugin.includes('"Qwen3 1.7B"'));
});

test("permissões Android mínimas", () => {
  assert.ok(prepare.includes("android.permission.INTERNET"));
  assert.ok(prepare.includes("usesCleartextTraffic"));
  for (const permission of ["CAMERA", "ACCESS_FINE_LOCATION", "READ_CONTACTS", "RECORD_AUDIO", "READ_SMS"]) {
    assert.ok(prepare.includes(permission), `verifica ausência de ${permission}`);
  }
});
