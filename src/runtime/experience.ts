/**
 * Experiência reutilizável da NEXORA.
 *
 * Duas formas de competência sem treinar modelo:
 *  1. Recuperar tarefas parecidas já resolvidas do dataset do estudo e injetá-las
 *     como exemplos no prompt (busca local TF-IDF, sem GPU).
 *  2. Promover missões verificadas a "receitas" (lições de sucesso) por repositório.
 */
import { parseDatasetLines, type StudyRecord } from "./study.ts";
import { addLesson, type Lesson } from "./lessons.ts";
import { goalTerms } from "./repoContext.ts";

export interface ScoredExample {
  record: StudyRecord;
  score: number;
}

const MAX_TEXT = 300;

function tokens(text: string): string[] {
  return (text ?? "").toLowerCase().match(/[a-zà-ÿ0-9_./-]{3,}/g) ?? [];
}

/** Pontuação TF-IDF leve contra o objetivo (sem dependências externas). */
export function rankExamples(goal: string, records: readonly StudyRecord[]): ScoredExample[] {
  const wants = goalTerms(goal);
  if (wants.length === 0 || records.length === 0) return [];

  const docs = records.map(record => tokens(`${record.file} ${record.task} ${record.summary ?? ""} ${record.evidence ?? ""}`));
  const df = new Map<string, number>();
  for (const doc of docs) {
    for (const term of new Set(doc)) df.set(term, (df.get(term) ?? 0) + 1);
  }

  const scored = records.map((record, index) => {
    const doc = docs[index];
    const counts = new Map<string, number>();
    for (const term of doc) counts.set(term, (counts.get(term) ?? 0) + 1);

    let score = 0;
    for (const term of wants) {
      const tf = counts.get(term) ?? 0;
      if (tf === 0) continue;
      const idf = Math.log((records.length + 1) / ((df.get(term) ?? 0) + 1)) + 1;
      score += tf * idf;
    }
    if (record.ok) score *= 1.25;
    return { record, score };
  });

  return scored.filter(item => item.score > 0).sort((a, b) => b.score - a.score);
}

export function retrieveSimilarExamples(
  goal: string,
  datasetJsonl: string,
  limit = 3
): StudyRecord[] {
  const records = parseDatasetLines(datasetJsonl).slice(-300);
  return rankExamples(goal, records).slice(0, limit).map(item => item.record);
}

export function formatExamples(records: readonly StudyRecord[], maxChars = 1800): string {
  if (records.length === 0) return "";
  const lines: string[] = ["Experiências parecidas (use como referência, confira antes de reutilizar):"];
  let used = lines[0].length;

  for (const record of records) {
    const summary = (record.summary ?? "").replace(/\s+/g, " ").slice(0, MAX_TEXT);
    const line = `- ${record.file}: ${record.task.slice(0, 140)} → ${summary || (record.ok ? "concluído" : "falhou")}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

/** Assinatura estável de um objetivo para promover receitas reutilizáveis. */
export function recipeSignature(goal: string): string {
  return `receita|${goalTerms(goal).slice(0, 8).join(" ")}`.slice(0, 120);
}

/** Promove uma missão verificada a receita; retorna a lista atualizada. */
export function promoteRecipe(
  list: readonly Lesson[],
  input: { scope: string; goal: string; summary: string; files: readonly string[]; verification?: string }
): Lesson[] {
  const method = [
    input.summary.slice(0, 220),
    input.files.length > 0 ? `arquivos: ${input.files.slice(0, 5).join(", ")}` : "",
    input.verification ? `verificação: ${input.verification.slice(0, 120)}` : ""
  ].filter(Boolean).join(" | ");

  if (!method.trim()) return [...list];
  return addLesson(list, {
    scope: input.scope,
    errorSignature: recipeSignature(input.goal),
    method: method.slice(0, 400),
    source: "missao-verificada"
  });
}

export function isRecipe(lesson: Lesson): boolean {
  return lesson.source === "missao-verificada" || lesson.errorSignature.startsWith("receita|");
}

export function formatRecipes(lessons: readonly Lesson[], maxChars = 1200): string {
  const recipes = lessons.filter(isRecipe);
  if (recipes.length === 0) return "";
  const lines: string[] = ["Receitas que já passaram na verificação:"];
  let used = lines[0].length;
  for (const lesson of recipes) {
    const line = `- ${lesson.errorSignature.replace(/^receita\|/, "")} → ${lesson.method}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.length > 1 ? lines.join("\n") : "";
}
