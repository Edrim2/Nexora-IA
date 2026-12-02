import test from "node:test";
import assert from "node:assert/strict";

import { MemoryWorkspace } from "../src/devintelligence/MemoryWorkspace.ts";
import { CodeWriter, applyLineEdits, applySearchReplace, EditError } from "../src/devintelligence/CodeWriter.ts";
import { AutoFix, normalizeTextFile, removeUnusedImport } from "../src/devintelligence/AutoFix.ts";

function project(): MemoryWorkspace {
  return new MemoryWorkspace("", {
    "src/App.tsx": "import React from \"react\";\nimport { Foo } from \"./Foo\";\n\nexport default function App() {\n  return <div>ok</div>;\n}\n",
    "src/Foo.ts": "export const Foo = 1;\n",
    "package.json": JSON.stringify({ name: "x", version: "0.0.1", scripts: { test: "node --test" } }, null, 2)
  });
}

// ----------------------------------------------------------- CodeWriter

test("MemoryWorkspace real", async () => {
  const fs = project();
  const listing = await fs.list("");
  assert.ok(listing.some(e => e.path === "package.json"));
  assert.ok(listing.some(e => e.kind === "dir" && e.path === "src"));
  assert.equal((await fs.list("src")).length, 2);
  assert.equal(await fs.exists("src/App.tsx"), true);
  assert.equal(await fs.exists("nope"), false);

  await fs.write("src/new.ts", "export {};\n");
  assert.equal(await fs.read("src/new.ts"), "export {};\n");
  await fs.rename("src/new.ts", "src/renamed.ts");
  assert.equal(await fs.exists("src/new.ts"), false);
  assert.equal(await fs.read("src/renamed.ts"), "export {};\n");
  await fs.remove("src/renamed.ts");
  assert.equal(await fs.exists("src/renamed.ts"), false);

  assert.deepEqual(Object.keys(fs.toJSON()).sort(), ["package.json", "src/App.tsx", "src/Foo.ts"]);
});

test("CodeWriter create/update/edit/rename/remove com diff", async () => {
  const fs = project();
  const writer = new CodeWriter(fs);

  const created = await writer.create("src/novo.ts", "export const a = 1;\n");
  assert.equal(created.kind, "create");
  assert.equal(created.before, null);
  assert.ok(created.diff.includes("+export const a = 1;"));
  assert.ok(created.id.length > 0);
  assert.equal(created.author, "agent");

  await assert.rejects(() => writer.create("src/novo.ts", "x"), /já existe/);

  const updated = await writer.update("src/novo.ts", "export const a = 2;\n");
  assert.equal(updated.before, "export const a = 1;\n");
  assert.equal(updated.after, "export const a = 2;\n");
  assert.ok(updated.diff.includes("-export const a = 1;"));
  assert.ok(updated.diff.includes("+export const a = 2;"));

  const edited = await writer.edit("src/novo.ts", [{ search: "a = 2", replace: "a = 3" }]);
  assert.equal(await fs.read("src/novo.ts"), "export const a = 3;\n");
  assert.equal(edited.kind, "update");

  const renamed = await writer.rename("src/novo.ts", "src/final.ts");
  assert.equal(renamed.kind, "rename");
  assert.equal(await fs.exists("src/final.ts"), true);

  const removed = await writer.remove("src/final.ts");
  assert.equal(removed.kind, "delete");
  assert.equal(await fs.exists("src/final.ts"), false);

  assert.equal(writer.history().length, 5);
});

test("CodeWriter dryRun não grava", async () => {
  const fs = project();
  const writer = new CodeWriter(fs);
  const before = await fs.read("src/Foo.ts");
  const change = await writer.update("src/Foo.ts", "destruído", { dryRun: true });
  assert.equal(await fs.read("src/Foo.ts"), before);
  assert.equal(change.after, "destruído");
  assert.ok(change.diff.includes("+destruído"));
});

test("CodeWriter undoLast restaura", async () => {
  const fs = project();
  const writer = new CodeWriter(fs);
  const original = await fs.read("src/Foo.ts");
  await writer.update("src/Foo.ts", "alterado\n");
  assert.equal(await fs.read("src/Foo.ts"), "alterado\n");
  await writer.undoLast();
  assert.equal(await fs.read("src/Foo.ts"), original);
});

test("edição por busca exata: ambíguo e inexistente rejeitados", () => {
  const content = "a b a";
  assert.equal(applySearchReplace(content, [{ search: "b", replace: "c" }]), "a c a");
  assert.throws(() => applySearchReplace(content, [{ search: "a", replace: "c" }]), /mais de uma vez/);
  assert.throws(() => applySearchReplace(content, [{ search: "z", replace: "c" }]), /não encontrado/);
  assert.throws(() => applySearchReplace(content, [{ search: "", replace: "c" }]), /vazio/);
});

test("edição por faixa de linhas", () => {
  const content = "1\n2\n3\n4\n";
  assert.equal(applyLineEdits(content, [{ startLine: 2, endLine: 3, replacement: "x" }]), "1\nx\n4\n");
  assert.equal(applyLineEdits(content, [{ startLine: 2, endLine: 2, replacement: "" }]), "1\n3\n4\n");
  assert.equal(applyLineEdits(content, [{ startLine: 1, endLine: 1, replacement: "a\nb" }]), "a\nb\n2\n3\n4\n");
  assert.throws(() => applyLineEdits(content, [{ startLine: 0, endLine: 1, replacement: "x" }]), /inválida/i);
  assert.throws(() => applyLineEdits(content, [{ startLine: 1, endLine: 99, replacement: "x" }]), /inválida/i);
  assert.throws(() => applyLineEdits(content, [{ startLine: 2, endLine: 1, replacement: "x" }]), /inválida/i);
});

test("segurança: não escreve fora do workspace nem em .env/.git", async () => {
  const fs = project();
  const writer = new CodeWriter(fs);
  await assert.rejects(() => writer.create("../fora.ts", "x"), /fora/);
  await assert.rejects(() => writer.create(".env", "SECRET=1"), /ambiente/);
  await assert.rejects(() => writer.create(".git/config", "x"), /Escrita bloqueada/);
});

test("preview não grava", async () => {
  const fs = project();
  const writer = new CodeWriter(fs);
  const before = await fs.read("src/Foo.ts");
  const diff = await writer.preview({ kind: "update", path: "src/Foo.ts", after: "x\n" });
  assert.ok(diff.includes("-export const Foo = 1;"));
  assert.ok(diff.includes("+x"));
  assert.equal(await fs.read("src/Foo.ts"), before);
});

// --------------------------------------------------------------- AutoFix

test("TS6133: remove import não utilizado de verdade", async () => {
  const fs = project();
  const fix = new AutoFix(fs);
  const proposal = await fix.proposeFix({
    kind: "typescript", severity: "error", code: "TS6133",
    message: "'Foo' is declared but its value is never read.",
    file: "src/App.tsx", line: 2, raw: ""
  });

  assert.equal(proposal.applicable, true);
  assert.equal(proposal.source, "deterministic");
  assert.equal(proposal.risk, "low");
  assert.ok(proposal.after!.includes("React"));
  assert.ok(!proposal.after!.includes("./Foo"));
  assert.ok(proposal.diff.includes("-import { Foo } from \"./Foo\";"));

  // não aplica sem autorização
  await assert.rejects(() => fix.applyFix(proposal, { authorized: false }), /não autorizada/i);
  assert.equal(await fs.read("src/App.tsx").then(c => c.includes("./Foo")), true);

  const applied = await fix.applyFix(proposal, { authorized: true });
  assert.equal(applied, true);
  assert.equal((await fs.read("src/App.tsx")).includes("./Foo"), false);
});

test("removeUnusedImport preserva o resto da linha", () => {
  const src = "import React, { useState } from \"react\";\nimport { A, B } from \"./x\";\n";

  const out = removeUnusedImport(src, "useState");
  assert.ok(out.includes("import React from \"react\";"), out);
  assert.ok(!out.includes("useState"), out);

  const out2 = removeUnusedImport(src, "A");
  assert.ok(out2.includes("import { B } from \"./x\";"), out2);
  assert.ok(out2.includes("import React, { useState } from \"react\";"), out2);

  // remove a linha inteira quando a importação fica vazia
  assert.ok(!removeUnusedImport("import { A } from \"x\";\nconst y = 1;\n", "A").includes("import"));
  // `as` local
  assert.ok(removeUnusedImport("import { A as X } from \"x\";\n", "X").trim() === "");
  // preserva side-effect imports
  assert.ok(removeUnusedImport("import \"./style.css\";\n", "A").includes("./style.css"));
});

test("sem regra aplicável => human, nunca inventa", async () => {
  const fs = project();
  const fix = new AutoFix(fs);
  const proposal = await fix.proposeFix({
    kind: "typescript", severity: "error", code: "TS2322",
    message: "Type 'string' is not assignable to type 'number'.",
    file: "src/Foo.ts", raw: ""
  });
  assert.equal(proposal.applicable, false);
  assert.equal(proposal.source, "human");
  assert.equal(proposal.requiresApproval, true);
  assert.equal(proposal.after, null);
  assert.equal(await fix.applyFix(proposal, { authorized: true }), false);
});

test("normalizeTextFile", () => {
  assert.equal(normalizeTextFile("a  \r\nb\t\r\n\r\n"), "a\nb\n");
  assert.equal(normalizeTextFile(""), "");
  assert.equal(normalizeTextFile("x"), "x\n");
});

test("EditError é exportado", () => {
  assert.ok(new EditError("x") instanceof Error);
});
