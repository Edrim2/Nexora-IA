import type { CodeAssistant } from "./AutoFix.ts";

/**
 * `FunctionCodeAssistant` — adapta qualquer função de geração ao contrato
 * `CodeAssistant`. Mantém `devintelligence` puro (não importa Capacitor).
 *
 * Ex.: ligar ao motor local `llama.cpp`:
 *   new FunctionCodeAssistant((prompt, systemPrompt) =>
 *     engine.generate(prompt, [{role:"system",content:systemPrompt??""}]).then(r => r.text))
 *
 * Sem função real → não há IA. `DevBrain.aiAssisted` permanece false.
 */
export class FunctionCodeAssistant implements CodeAssistant {
  private readonly generate: (prompt: string, systemPrompt?: string) => Promise<string>;

  constructor(generate: (prompt: string, systemPrompt?: string) => Promise<string>) {
    this.generate = generate;
  }

  async proposeFix(prompt: string, systemPrompt?: string): Promise<string> {
    return this.generate(prompt, systemPrompt);
  }
}
