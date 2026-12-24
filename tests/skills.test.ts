import test from "node:test";
import assert from "node:assert/strict";

import {
  activeSkillContext, formatSkillList, loadSkills, parseSkillCommand,
  parseSkillMarkdown, saveSkills, upsertSkill
} from "../src/runtime/skills.ts";
import { buildSystemPrompt } from "../src/chat/nexoraPersona.ts";

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

test("parseSkillCommand entende lista, link, branch, ativar/desativar/remover", () => {
  assert.deepEqual(parseSkillCommand("/skill"), { action: "list" });
  assert.deepEqual(parseSkillCommand("/skill Edrim2/minha-skill"), {
    action: "install", repo: { owner: "Edrim2", repo: "minha-skill", branch: undefined }
  });
  assert.deepEqual(parseSkillCommand("/skill https://github.com/Edrim2/repo/tree/dev"), {
    action: "install", repo: { owner: "Edrim2", repo: "repo", branch: "dev" }
  });
  assert.deepEqual(parseSkillCommand("/skill off fps"), { action: "disable", name: "fps" });
  assert.deepEqual(parseSkillCommand("/skill remover fps"), { action: "remove", name: "fps" });
  assert.equal(parseSkillCommand("/skill ../etc/passwd"), null);
});

test("parseSkillMarkdown lê frontmatter e limita o tamanho", () => {
  const md = [
    "---",
    "name: FPS Pro",
    "description: Como montar jogos de tiro",
    "keywords: jogo, fps, tiro",
    "---",
    "Use canvas e requestAnimationFrame."
  ].join("\n");
  const skill = parseSkillMarkdown(md, "fallback", "https://raw.githubusercontent.com/a/b/main/SKILL.md");
  assert.equal(skill.name, "fps-pro");
  assert.equal(skill.description, "Como montar jogos de tiro");
  assert.deepEqual(skill.keywords, ["jogo", "fps", "tiro"]);
  assert.match(skill.content, /requestAnimationFrame/);
  assert.equal(skill.enabled, true);
});

test("skills persistem, filtram por keywords e entram no system prompt", () => {
  const store = memory();
  const fps = parseSkillMarkdown(
    "---\nname: fps\ndescription: jogos de tiro\nkeywords: jogo, fps\n---\nUse WASD.",
    "fps", "url-fps"
  );
  const geral = parseSkillMarkdown("Sempre responda com testes.", "geral", "url-geral");
  saveSkills(upsertSkill(upsertSkill([], fps), geral), store);
  const loaded = loadSkills(store);
  assert.ok(loaded.some(skill => skill.name === "fps"));
  assert.ok(loaded.some(skill => skill.name === "geral"));

  const context = activeSkillContext("crie um jogo fps", loadSkills(store));
  assert.match(context, /skill: fps/);
  assert.match(context, /skill: geral/);
  assert.match(buildSystemPrompt([], context), /Use WASD/);

  const onlyGeneral = activeSkillContext("explique uma função", [fps, geral]);
  assert.doesNotMatch(onlyGeneral, /skill: fps/);
  assert.match(onlyGeneral, /skill: geral/);
  assert.match(formatSkillList([fps, geral]), /jogos de tiro/);
});
