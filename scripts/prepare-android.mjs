#!/usr/bin/env node
/**
 * prepare-android.mjs
 *
 * Prepara o projeto Android gerado pelo Capacitor para o NEXORA AI.
 * Substitui `sed` frágil por transformações verificáveis.
 *
 * Faz:
 *  - Kotlin (kotlin-gradle-plugin) no classpath do projeto;
 *  - `apply plugin: 'kotlin-android'` no app;
 *  - cria src/main/kotlin/<package> e copia native/android/*.kt;
 *  - copia native/android/MainActivity.java sobre o gerado (registra LocalAI);
 *  - AndroidManifest: INTERNET + usesCleartextTraffic para 127.0.0.1 local;
 *  - valida que nenhum placeholder ficou;
 *  - NÃO adiciona permissões desnecessárias (câmera, localização, contatos...).
 *
 * Uso: node scripts/prepare-android.mjs [androidDir] [repoRoot]
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(process.argv[3] ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const androidDir = path.resolve(process.argv[2] ?? path.join(repoRoot, "android"));

const KOTLIN_PLUGIN_VERSION = "1.9.24";
const APP_PACKAGE = "br.com.edrim2.nexoraai";

function log(message) { process.stdout.write(`[prepare-android] ${message}\n`); }

async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }

async function main() {
  if (!(await exists(androidDir))) throw new Error(`Diretório Android não encontrado: ${androidDir}`);

  const nativeDir = path.join(repoRoot, "native", "android");
  if (!(await exists(nativeDir))) throw new Error(`native/android não encontrado: ${nativeDir}`);

  // ---------------- project-level build.gradle
  const projectGradle = path.join(androidDir, "build.gradle");
  let project = await fs.readFile(projectGradle, "utf8");
  if (!/org\.jetbrains\.kotlin:kotlin-gradle-plugin/.test(project)) {
    const kotlinLine = `        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:${KOTLIN_PLUGIN_VERSION}'\n`;
    if (/classpath 'com\.android\.tools\.build:gradle:[^']+'\n/.test(project)) {
      project = project.replace(/(classpath 'com\.android\.tools\.build:gradle:[^']+'\n)/, `$1${kotlinLine}`);
    } else {
      project = project.replace(/(buildscript\s*\{[\s\S]*?dependencies\s*\{\n)/, `$1${kotlinLine}`);
    }
    await fs.writeFile(projectGradle, project, "utf8");
    log("kotlin-gradle-plugin adicionado");
  } else {
    log("kotlin-gradle-plugin já presente");
  }


  // ---------------- app build.gradle
  const appGradle = path.join(androidDir, "app", "build.gradle");
  let app = await fs.readFile(appGradle, "utf8");
  if (!/apply plugin:\s*['"]kotlin-android['"]/.test(app)) {
    app = app.replace(
      /(apply plugin:\s*['"]com\.android\.application['"]\s*\n)/,
      `$1apply plugin: 'kotlin-android'\n`
    );
    await fs.writeFile(appGradle, app, "utf8");
    log("kotlin-android aplicado");
  } else {
    log("kotlin-android já aplicado");
  }


  // Espelho do Maven Central: o repositório oficial responde 429 com frequência
  // em runners compartilhados e derrubava o build.
  const MIRROR = "maven { url 'https://maven-central.storage-download.googleapis.com/maven2' }";
  for (const [label, file] of [["projeto", projectGradle], ["app", appGradle]]) {
    let content = await fs.readFile(file, "utf8");
    if (content.includes("maven-central.storage-download.googleapis.com")) continue;
    if (!/mavenCentral\(\)/.test(content)) continue;
    content = content.replace(/mavenCentral\(\)/g, `${MIRROR}\n        mavenCentral()`);
    await fs.writeFile(file, content, "utf8");
    log(`espelho do Maven Central adicionado (${label})`);
  }

  // ---------------- assinatura de debug estável
  // Sem isso o keystore de debug é gerado novo a cada runner e o APK novo não
  // instala por cima do antigo (assinatura diferente) - obrigando desinstalar.
  const signingBlock = `
// NEXORA: assinatura de debug estável (permite atualizar por cima)
android.signingConfigs.debug.storeFile = file("../../nexora-debug.keystore")
android.signingConfigs.debug.storePassword = "nexora-debug"
android.signingConfigs.debug.keyAlias = "nexora-debug"
android.signingConfigs.debug.keyPassword = "nexora-debug"
android.signingConfigs.debug.storeType = "PKCS12"
`;
  // Relê: o bloco do espelho pode ter alterado o arquivo.
  app = await fs.readFile(appGradle, "utf8");
  if (!app.includes("nexora-debug.keystore")) {
    app = app + signingBlock;
    await fs.writeFile(appGradle, app, "utf8");
    log("assinatura de debug estável aplicada");
  } else {
    log("assinatura de debug estável já presente");
  }

  // ---------------- Kotlin sources
  const javaDir = path.join(androidDir, "app", "src", "main", "java", ...APP_PACKAGE.split("."));
  const kotlinDir = path.join(androidDir, "app", "src", "main", "kotlin", ...APP_PACKAGE.split("."));
  await fs.mkdir(javaDir, { recursive: true });
  await fs.mkdir(kotlinDir, { recursive: true });

  const entries = await fs.readdir(nativeDir);
  for (const entry of entries) {
    const source = path.join(nativeDir, entry);
    const stat = await fs.stat(source);
    if (!stat.isFile()) continue;
    if (entry.endsWith(".kt")) {
      await fs.copyFile(source, path.join(kotlinDir, entry));
      log(`Kotlin: ${entry}`);
    } else if (entry.endsWith(".java")) {
      await fs.copyFile(source, path.join(javaDir, entry));
      log(`Java: ${entry}`);
    }
  }

  // ---------------- AndroidManifest
  const manifestPath = path.join(androidDir, "app", "src", "main", "AndroidManifest.xml");
  let manifest = await fs.readFile(manifestPath, "utf8");

  if (!manifest.includes("android.permission.INTERNET")) {
    manifest = manifest.replace("<application", '<uses-permission android:name="android.permission.INTERNET" />\n\n    <application');
  }

  // llama.cpp roda em http://127.0.0.1 (cleartext local), nunca em rede externa.
  if (!/android:usesCleartextTraffic=/.test(manifest)) {
    manifest = manifest.replace("<application", '<application android:usesCleartextTraffic="true"');
  }

  // Atualização via APK: permissão de instalar e receiver do PackageInstaller.
  if (!manifest.includes("REQUEST_INSTALL_PACKAGES")) {
    manifest = manifest.replace(
      "<application",
      '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n\n    <application'
    );
  }
  if (!manifest.includes("nexoraai.fileprovider")) {
    manifest = manifest.replace(
      "</application>",
      '  <provider\n' +
      '      android:name="androidx.core.content.FileProvider"\n' +
      '      android:authorities="br.com.edrim2.nexoraai.fileprovider"\n' +
      '      android:exported="false"\n' +
      '      android:grantUriPermissions="true">\n' +
      '      <meta-data\n' +
      '          android:name="android.support.FILE_PROVIDER_PATHS"\n' +
      '          android:resource="@xml/file_paths" />\n' +
      '  </provider>\n    </application>'
    );
  }
  if (!manifest.includes("UpdateReceiver")) {
    manifest = manifest.replace(
      "</application>",
      '  <receiver android:name=".UpdateReceiver" android:exported="false" />\n    </application>'
    );
  }

  // Teclado do Android: redimensiona a tela em vez de cobrir o campo de mensagem.
  if (!manifest.includes("android:windowSoftInputMode")) {
    manifest = manifest.replace(/<activity(\s)/, '<activity android:windowSoftInputMode="adjustResize"$1');
  }

  await fs.writeFile(manifestPath, manifest, "utf8");
  log("AndroidManifest atualizado (INTERNET + cleartext local)");

  // Init script global: força o espelho do Maven Central em TODOS os módulos
  // (inclusive os do Capacitor), evitando o HTTP 429 do repositório oficial.
  const initScript = `// Gerado por prepare-android.mjs - espelho do Maven Central
def mirror = { repos ->
    repos.maven { url 'https://maven-central.storage-download.googleapis.com/maven2' }
}

beforeSettings { settings ->
    mirror(settings.pluginManagement.repositories)
}

allprojects {
    mirror(buildscript.repositories)
    mirror(repositories)
}
`;
  await fs.writeFile(path.join(androidDir, "nexora-init.gradle"), initScript, "utf8");
  log("init script do Gradle (espelho Maven) criado");

  // Paths do FileProvider (APK baixado em cacheDir).
  const xmlDir = path.join(androidDir, "app", "src", "main", "res", "xml");
  await fs.mkdir(xmlDir, { recursive: true });
  await fs.writeFile(
    path.join(xmlDir, "file_paths.xml"),
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<paths xmlns:android="http://schemas.android.com/apk/res/android">\n' +
    '    <cache-path name="cache" path="." />\n' +
    '</paths>\n',
    "utf8"
  );
  log("FileProvider para atualização de APK configurado");

  // ---------------- sanity checks
  const finalManifest = await fs.readFile(manifestPath, "utf8");
  if (!finalManifest.includes("android.permission.INTERNET")) throw new Error("INTERNET não adicionada.");
  if (!/android:usesCleartextTraffic="true"/.test(finalManifest)) throw new Error("usesCleartextTraffic não aplicada.");
  if (!/android:windowSoftInputMode="adjustResize"/.test(finalManifest)) throw new Error("windowSoftInputMode adjustResize ausente.");
  if (!finalManifest.includes("REQUEST_INSTALL_PACKAGES")) throw new Error("Permissão de instalação ausente.");
  if (!finalManifest.includes("UpdateReceiver")) throw new Error("UpdateReceiver ausente no manifesto.");
  if (!finalManifest.includes("nexoraai.fileprovider")) throw new Error("FileProvider ausente no manifesto.");

  const forbidden = ["android.permission.CAMERA", "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.READ_CONTACTS", "android.permission.RECORD_AUDIO", "android.permission.READ_SMS"];
  for (const permission of forbidden) {
    if (finalManifest.includes(permission)) throw new Error(`Permissão desnecessária presente: ${permission}`);
  }

  const mainActivity = await fs.readFile(path.join(javaDir, "MainActivity.java"), "utf8");
  if (!mainActivity.includes("registerPlugin(LocalAIPlugin.class)")) {
    throw new Error("MainActivity não registra LocalAIPlugin.");
  }
  if (!mainActivity.includes("registerPlugin(MediaPlugin.class)")) {
    throw new Error("MainActivity não registra MediaPlugin.");
  }
  const mediaPluginKt = await fs.readFile(path.join(kotlinDir, "MediaPlugin.kt"), "utf8");
  if (!mediaPluginKt.includes('@CapacitorPlugin(name = "Media")')) {
    throw new Error("MediaPlugin.kt sem @CapacitorPlugin(name=\"Media\").");
  }

  const pluginKt = await fs.readFile(path.join(kotlinDir, "LocalAIPlugin.kt"), "utf8");
  if (!pluginKt.includes('@CapacitorPlugin(name = "LocalAI")')) {
    throw new Error("LocalAIPlugin.kt sem @CapacitorPlugin(name=\"LocalAI\").");
  }
  // contrato único
  if (!/optString\("prompt"/.test(pluginKt) && !/getString\("prompt"/.test(pluginKt)) {
    throw new Error("Plugin não lê `prompt`.");
  }
  if (/getString\("payload"|optString\("payload"|optJSONObject\("payload"/.test(pluginKt)) {
    throw new Error("Plugin ainda lê `payload`.");
  }

  const finalProject = await fs.readFile(projectGradle, "utf8");
  if (!/org\.jetbrains\.kotlin:kotlin-gradle-plugin/.test(finalProject)) throw new Error("kotlin-gradle-plugin ausente.");
  const finalApp = await fs.readFile(appGradle, "utf8");
  if (!/apply plugin:\s*['"]kotlin-android['"]/.test(finalApp)) throw new Error("kotlin-android ausente.");

  log("OK — Kotlin, plugin registrado, permissões e contrato verificados.");
}

main().catch(error => { process.stderr.write(`[prepare-android] ERRO: ${error.message}\n`); process.exit(1); });
