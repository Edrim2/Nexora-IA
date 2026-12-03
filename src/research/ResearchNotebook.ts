/** Caderno de pesquisa persistente. Real, sem IA inventada. */

export type SourceKind = "url" | "note" | "document" | "dataset" | "excerpt";

export interface Source {
  id: string;
  kind: SourceKind;
  title: string;
  /** URL original, se houver. */
  url?: string;
  /** Trecho/observação registrada pelo usuário. */
  excerpt?: string;
  /** `true` se o usuário verificou a origem. Nunca inferido. */
  verified: boolean;
  addedAt: number;
  note?: string;
}

export interface Question {
  id: string;
  text: string;
  answer?: string;
  status: "open" | "answered" | "blocked";
  sourceIds: string[];
}

export interface Finding {
  id: string;
  text: string;
  /** Fontes que sustentam. Vazio = "não verificado". */
  sourceIds: string[];
  confidence: "unverified" | "low" | "medium" | "high";
  createdAt: number;
}

export interface ResearchTopic {
  id: string;
  title: string;
  question: string;
  createdAt: number;
  updatedAt: number;
  sources: Source[];
  questions: Question[];
  findings: Finding[];
  tags: string[];
}

const KEY = "nexora.research.v1";

function load(): ResearchTopic[] {
  try { const raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) as ResearchTopic[] : []; }
  catch { return []; }
}
function save(topics: ResearchTopic[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(topics)); } catch { /* sem armazenamento */ }
}

export class ResearchNotebook {
  list(): ResearchTopic[] { return load(); }
  get(id: string): ResearchTopic | null { return load().find(t => t.id === id) ?? null; }

  create(title: string, question = ""): ResearchTopic {
    const now = Date.now();
    const topic: ResearchTopic = {
      id: `topic-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      title: title.trim() || "Novo tópico", question, createdAt: now, updatedAt: now,
      sources: [], questions: [], findings: [], tags: []
    };
    const topics = load(); topics.unshift(topic); save(topics); return topic;
  }

  remove(id: string): boolean {
    const topics = load(); const next = topics.filter(t => t.id !== id);
    if (next.length === topics.length) return false; save(next); return true;
  }

  update(id: string, patch: Partial<Pick<ResearchTopic, "title" | "question" | "tags">>): ResearchTopic | null {
    return this.mutate(id, t => ({ ...t, ...patch }));
  }

  addSource(id: string, source: Omit<Source, "id" | "addedAt" | "verified"> & { verified?: boolean }): ResearchTopic | null {
    return this.mutate(id, t => ({
      ...t,
      sources: [...t.sources, {
        id: `src-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        addedAt: Date.now(), verified: source.verified ?? false, ...source
      }]
    }));
  }

  setSourceVerified(id: string, sourceId: string, verified: boolean): ResearchTopic | null {
    return this.mutate(id, t => ({ ...t, sources: t.sources.map(s => s.id === sourceId ? { ...s, verified } : s) }));
  }

  removeSource(id: string, sourceId: string): ResearchTopic | null {
    return this.mutate(id, t => ({ ...t, sources: t.sources.filter(s => s.id !== sourceId) }));
  }

  addQuestion(id: string, text: string): ResearchTopic | null {
    return this.mutate(id, t => ({
      ...t,
      questions: [...t.questions, { id: `q-${Date.now().toString(36)}`, text, status: "open", sourceIds: [] }]
    }));
  }

  answerQuestion(id: string, questionId: string, answer: string, sourceIds: string[] = []): ResearchTopic | null {
    return this.mutate(id, t => ({
      ...t,
      questions: t.questions.map(q => q.id === questionId ? { ...q, answer, status: "answered", sourceIds } : q)
    }));
  }

  addFinding(id: string, text: string, sourceIds: string[] = [], confidence: Finding["confidence"] = "unverified"): ResearchTopic | null {
    return this.mutate(id, t => ({
      ...t,
      findings: [...t.findings, { id: `f-${Date.now().toString(36)}`, text, sourceIds, confidence, createdAt: Date.now() }]
    }));
  }

  exportMarkdown(topic: ResearchTopic): string {
    const lines: string[] = [`# ${topic.title}`, ""];
    if (topic.question) { lines.push(`**Pergunta:** ${topic.question}`, ""); }
    lines.push("## Fontes", "");
    if (topic.sources.length === 0) lines.push("_Nenhuma fonte registrada._");
    for (const s of topic.sources) {
      lines.push(`- [${s.verified ? "verificada" : "não verificada"}] ${s.title}${s.url ? ` — ${s.url}` : ""}`);
      if (s.excerpt) lines.push(`  > ${s.excerpt.replace(/\n/g, " ")}`);
    }
    lines.push("", "## Perguntas", "");
    for (const q of topic.questions) {
      lines.push(`- **${q.status}**: ${q.text}${q.answer ? ` → ${q.answer}` : ""}`);
    }
    lines.push("", "## Conclusões", "");
    for (const f of topic.findings) {
      lines.push(`- (${f.confidence}${f.sourceIds.length ? `, ${f.sourceIds.length} fonte(s)` : ", sem fonte"}) ${f.text}`);
    }
    lines.push("", "_Nenhuma conclusão é gerada automaticamente. Confira as fontes._", "");
    return lines.join("\n");
  }

  exportJSON(topic: ResearchTopic): string { return JSON.stringify(topic, null, 2); }

  private mutate(id: string, fn: (t: ResearchTopic) => ResearchTopic): ResearchTopic | null {
    const topics = load(); const index = topics.findIndex(t => t.id === id);
    if (index === -1) return null;
    topics[index] = { ...fn(topics[index]), updatedAt: Date.now() };
    save(topics); return topics[index];
  }
}

/** Fetch injetável (appFetch no Android evita CORS via CapacitorHttp). */
export type SourceFetcher = (url: string) => Promise<{ ok: boolean; status: number; text: string }>;

const defaultFetcher: SourceFetcher = async (url) => {
  const response = await fetch(url);
  return { ok: response.ok, status: response.status, text: await response.text() };
};

/** Tenta obter o conteúdo de uma URL. Falha honestamente (CORS/rede/HTTP). */
export async function fetchSourceText(url: string, fetcher: SourceFetcher = defaultFetcher): Promise<{ ok: boolean; text: string; error?: string }> {
  try {
    const response = await fetcher(url);
    if (!response.ok) return { ok: false, text: "", error: `HTTP ${response.status}` };
    return { ok: true, text: stripHtml(response.text).slice(0, 20000) };
  } catch (error) {
    return { ok: false, text: "", error: error instanceof Error ? error.message : "Falha de rede/CORS" };
  }
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\s+/g, " ").trim();
}
