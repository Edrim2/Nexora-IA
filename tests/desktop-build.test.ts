import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relative: string) =>
  readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

const builder = read("electron/electron-builder.yml");
const windows = read(".github/workflows/desktop-exe.yml");
const linux = read(".github/workflows/linux.yml");
const macos = read(".github/workflows/macos.yml");
const web = read(".github/workflows/web-build.yml");
const pkg = JSON.parse(read("package.json")) as { version: string; scripts: Record<string, string> };
const version = JSON.parse(read("version.json")) as { version: string; url: string };

test("electron-builder cobre Windows, macOS e Linux com os mesmos arquivos", () => {
  assert.match(builder, /directories:\s*\n\s*output:\s*release/);
  assert.match(builder, /npmRebuild:\s*false/);
  assert.match(builder, /nodeGypRebuild:\s*false/);
  assert.match(builder, /asar:\s*true/);
  for (const file of ["dist/**/*", "electron/dist/**/*", "electron/package.json", "package.json"]) {
    assert.ok(builder.includes(`- ${file}`), file);
  }

  // Windows: instalador NSIS + portable, ambos x64.
  assert.match(builder, /target:\s*nsis/);
  assert.match(builder, /target:\s*portable/);
  assert.match(builder, /icon:\s*build\/icon\.ico/);
  assert.match(builder, /artifactName:\s*Nexora-IA-\$\{version\}-setup\.\$\{ext\}/);
  assert.match(builder, /artifactName:\s*Nexora-IA-\$\{version\}-portable\.\$\{ext\}/);

  // macOS: DMG + ZIP universal, sem assinatura.
  assert.match(builder, /target:\s*dmg/);
  assert.match(builder, /target:\s*zip/);
  assert.match(builder, /-\s*universal/);
  assert.match(builder, /identity:\s*null/);

  // Linux: AppImage + deb x64.
  assert.match(builder, /target:\s*AppImage/);
  assert.match(builder, /target:\s*deb/);
  assert.match(builder, /maintainer:\s*Edrim2/);
});

test("workflows desktop usam o config certo, release/ e publicam na tag", () => {
  for (const [name, workflow, builderTarget] of [
    ["windows", windows, "--win --x64"],
    ["linux", linux, "--linux --x64"],
    ["macos", macos, "--mac --universal"]
  ] as const) {
    assert.ok(workflow.includes(`npx electron-builder ${builderTarget} --config electron/electron-builder.yml`), name);
    assert.ok(workflow.includes("npm run electron:compile"), `${name}: compila o Electron antes`);
    assert.ok(workflow.includes("npm ci"), `${name}: instala dependências`);
    assert.ok(!workflow.includes("dist-electron"), `${name}: não usa a pasta antiga`);
    assert.match(workflow, /tags:\s*\n\s*-\s*"V\*"/, `${name}: dispara em tag V*`);
    assert.match(workflow, /permissions:\s*\n\s*contents:\s*write/, `${name}: pode anexar na release`);
    assert.ok(workflow.includes("if: ${{ github.ref_type == 'tag' }}"), `${name}: só publica em tag`);
    assert.ok(workflow.includes("gh release upload"), `${name}: anexa artefatos`);
    assert.ok(workflow.includes("version.json"), `${name}: notas da release`);
    assert.match(workflow, /node-version:\s*22/, `${name}: Node 22`);
    assert.ok(workflow.includes("upload-artifact@v4"), `${name}: guarda artefato`);
  }

  // Windows: verificador dos dois EXEs, retry e sem assinatura automática.
  assert.ok(windows.includes("steps.winbuild.outcome == 'failure'"));
  assert.ok(windows.includes("CSC_IDENTITY_AUTO_DISCOVERY"));
  assert.ok(windows.includes("release/*-setup.exe"));
  assert.ok(windows.includes("release/*-portable.exe"));
  assert.ok(windows.includes("release/*.exe"));

  // macOS: universal e sem assinatura.
  assert.ok(macos.includes("--universal"));
  assert.ok(macos.includes('CSC_IDENTITY_AUTO_DISCOVERY: "false"'));
  assert.ok(macos.includes("release/*.dmg"));
  assert.ok(macos.includes("release/*.zip"));
  assert.ok(macos.includes("macos-15-intel"), "macOS: runner Intel principal");
  assert.ok(macos.includes("build-mac-retry"), "macOS: segunda tentativa em outro pool Intel");
  assert.ok(macos.includes("macos-26-intel"), "macOS: retry usa macos-26-intel");

  // Linux: AppImage + deb.
  assert.ok(linux.includes("release/*.AppImage"));
  assert.ok(linux.includes("release/*.deb"));

  // Web: build + zip publicado na release.
  assert.ok(web.includes("npm run build"));
  assert.ok(web.includes("web.zip"));
  assert.ok(web.includes("if: ${{ github.ref_type == 'tag' }}"));
  assert.match(web, /permissions:\s*\n\s*contents:\s*write/);
});

test("scripts electron empacotam nas três plataformas", () => {
  for (const script of ["electron:build", "electron:build:win", "electron:build:mac", "electron:build:linux", "electron:build:dir"]) {
    assert.ok(pkg.scripts[script], script);
  }
  assert.ok(pkg.scripts["electron:build"].includes("--win --x64"));
  assert.ok(pkg.scripts["electron:build:mac"].includes("--mac --universal"));
  assert.ok(pkg.scripts["electron:build:linux"].includes("--linux --x64"));
  assert.ok(pkg.scripts["electron:build"].includes("--config electron/electron-builder.yml"));
});

test("versão da release bate entre package.json, version.json e updateCheck", () => {
  const updateCheck = read("src/runtime/updateCheck.ts");
  assert.equal(version.version, pkg.version);
  assert.ok(updateCheck.includes(`export const APP_VERSION = "${pkg.version}"`));
  assert.ok(version.url.endsWith(`/V${pkg.version}`));
});
