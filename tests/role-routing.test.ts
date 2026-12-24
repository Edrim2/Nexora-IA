import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_AI_SETTINGS, normalizeAiSettings } from "../src/ai/aiSettings.ts";
import {
  DEFAULT_ROLE_ROUTING,
  generateForRole,
  normalizeRoleRouting,
  resolveRoleRoute
} from "../src/ai/roleRouting.ts";
import type { NexoraCore } from "../src/core/NexoraCore.ts";

test("normalizeRoleRouting valida provedores e limpa modelos", () => {
  assert.deepEqual(normalizeRoleRouting({}), DEFAULT_ROLE_ROUTING);
  const roles = normalizeRoleRouting({
    planProvider: "copilot",
    planModel: "  gpt-4o  ",
    coderProvider: "invalido",
    reviewerModel: "claude-sonnet-4.5"
  });
  assert.equal(roles.planProvider, "copilot");
  assert.equal(roles.planModel, "gpt-4o");
  assert.equal(roles.coderProvider, "");
  assert.equal(roles.reviewerModel, "claude-sonnet-4.5");
});

test("resolveRoleRoute herda padrão e aplica orçamento por papel", () => {
  const settings = normalizeAiSettings({ provider: "copilot", copilotModel: "gpt-4o" });
  const chat = resolveRoleRoute(settings, "chat");
  assert.equal(chat.provider, "copilot");
  assert.equal(chat.model, "gpt-4o");

  const plan = resolveRoleRoute(settings, "plan");
  assert.equal(plan.maxTokens, settings.budgets.planMaxTokens);
  assert.equal(plan.temperature, 0.3);

  const reviewer = resolveRoleRoute({ ...settings, roles: normalizeRoleRouting({ reviewerProvider: "opencode", reviewerModel: "revisora" }) }, "reviewer");
  assert.equal(reviewer.provider, "opencode");
  assert.equal(reviewer.model, "revisora");
  assert.equal(reviewer.maxTokens, settings.budgets.reviewMaxTokens);
});

test("generateForRole envia papel e modelo ao provedor escolhido", async () => {
  const calls: Array<{ prompt: string; options: Record<string, unknown>; mode: string }> = [];
  const core = {
    async generate(prompt: string, options: Record<string, unknown>, mode: string) {
      calls.push({ prompt, options, mode });
      return { text: "resposta", provider: "cloud" as const };
    }
  } as unknown as NexoraCore;

  const settings = normalizeAiSettings({
    provider: "copilot",
    copilotModel: "gpt-4o",
    roles: { planProvider: "opencode", planModel: "planejador-forte" }
  });
  const text = await generateForRole(core, settings, "plan", "monte um plano");
  assert.equal(text, "resposta");
  assert.equal(calls[0].mode, "opencode");
  assert.equal(calls[0].options.model, "planejador-forte");
});

test("generateForRole cai no fallback real se o provedor do papel falhar", async () => {
  const modes: string[] = [];
  const core = {
    async generate(_prompt: string, _options: Record<string, unknown>, mode: string) {
      modes.push(mode);
      if (mode === "opencode") throw new Error("indisponível");
      return { text: "fallback real", provider: "cloud" as const };
    }
  } as unknown as NexoraCore;

  const settings = normalizeAiSettings({
    provider: "copilot",
    roles: { reviewerProvider: "opencode" }
  });
  const text = await generateForRole(core, settings, "reviewer", "revise");
  assert.equal(text, "fallback real");
  assert.deepEqual(modes, ["opencode", "auto"]);
});
