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

test("skill geral de jogos cobre vários gêneros e não impõe arma no Minecraft", () => {
  const store = memory();
  const skills = loadSkills(store);
  assert.ok(skills.some(skill => skill.name === "jogos"));
  assert.equal(isBuiltinSkill("jogos"), true);

  const minecraft = activeSkillContext("crie um jogo estilo Minecraft", skills);
  assert.match(minecraft, /skill: jogos/);
  assert.match(minecraft, /mineração e colocação/);
  assert.match(minecraft, /NÃO ganha arma/);

  for (const genre of ["plataforma", "puzzle", "rpg", "corrida", "xadrez", "fps"]) {
    assert.ok(activeSkillContext(`crie um jogo de ${genre}`, skills).includes("skill: jogos"), genre);
  }
  assert.equal(activeSkillContext("explique matemática", skills), "");
  assert.equal(BUILTIN_SKILLS.length, 1);
});

test("skill interna pode ser desativada e reativada", () => {
  const store = memory();
  const disabled = loadSkills(store).map(skill =>
    skill.name === "jogos" ? { ...skill, enabled: false } : skill
  );
  saveSkills(disabled, store);
  assert.equal(activeSkillContext("crie um jogo fps", loadSkills(store)), "");

  const enabled = loadSkills(store).map(skill =>
    skill.name === "jogos" ? { ...skill, enabled: true } : skill
  );
  saveSkills(enabled, store);
  assert.match(activeSkillContext("crie um jogo minecraft", loadSkills(store)), /jogos/);
});
