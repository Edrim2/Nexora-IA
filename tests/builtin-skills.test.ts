import test from "node:test";
import assert from "node:assert/strict";

import { BUILTIN_SKILLS, isBuiltinSkill } from "../src/runtime/builtinSkills.ts";
import { activeSkillContext, loadSkills, saveSkills } from "../src/runtime/skills.ts";

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

test("skill interna de jogos entra automaticamente em pedidos de FPS", () => {
  const store = memory();
  const skills = loadSkills(store);
  assert.ok(skills.some(skill => skill.name === "jogos-fps"));
  assert.equal(isBuiltinSkill("jogos-fps"), true);

  const ctx = activeSkillContext("crie um FPS estilo CS2", skills);
  assert.match(ctx, /skill: jogos-fps/);
  assert.match(ctx, /requestAnimationFrame/);
  assert.match(ctx, /botão Iniciar/);
  assert.equal(activeSkillContext("explique matemática", skills), "");
});

test("skill interna pode ser desativada e reativada", () => {
  const store = memory();
  const disabled = loadSkills(store).map(skill =>
    skill.name === "jogos-fps" ? { ...skill, enabled: false } : skill
  );
  saveSkills(disabled, store);
  assert.equal(activeSkillContext("crie um jogo fps", loadSkills(store)), "");

  const enabled = loadSkills(store).map(skill =>
    skill.name === "jogos-fps" ? { ...skill, enabled: true } : skill
  );
  saveSkills(enabled, store);
  assert.match(activeSkillContext("crie um jogo fps", loadSkills(store)), /jogos-fps/);
  assert.equal(BUILTIN_SKILLS.length, 1);
});
