/**
 * Contexto sob demanda para missões: árvore + índice de símbolos + arquivos
 * mais relevantes ao objetivo, dentro de um orçamento configurável.
 *
 * A IA também pode pedir qualquer outro arquivo com a ferramenta `read`
 * durante a missão, em vez de receber o repositório inteiro truncado.
 */
import { buildRepoContext } from "./repoContext.ts";

export interface MissionContextInput {
  goal: string;
  files: Record<string, string>;
  extra?: string;
  maxChars?: number;
  maxFiles?: number;
}

export function buildMissionContext(input: MissionContextInput): string {
  const built = buildRepoContext(input.files, input.goal, {
    maxChars: input.maxChars ?? 24000,
    maxFiles: input.maxFiles ?? 8
  });

  const parts = [built.text];
  if (input.extra?.trim()) parts.push("", input.extra.trim());
  parts.push(
    "",
    "Se precisar de outro arquivo que não aparece acima, use a ferramenta read para carregá-lo sob demanda."
  );
  return parts.join("\n");
}
