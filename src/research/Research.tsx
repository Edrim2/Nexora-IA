import { useEffect, useMemo, useState } from "react";
import { BookOpen, Download, Link2, Plus, RefreshCw, Search, ShieldCheck, Trash2 } from "lucide-react";

import { HybridEngine } from "../ai/HybridEngine.ts";
import { LocalEngine } from "../ai/LocalEngine.ts";
import { useDialog } from "../app/dialogs.tsx";
import { appFetch } from "../app/capacitorFetch.ts";
import { NO_WEB_SEARCH_MESSAGE, NoSearchProvider, SearXngProvider, type SearchProvider, type SearchResult } from "./SearchProvider.ts";
import { fetchSourceText, ResearchNotebook, type ResearchTopic, type SourceKind } from "./ResearchNotebook.ts";

const notebook = new ResearchNotebook();

export default function Research() {
  const dialog = useDialog();
  const [topics, setTopics] = useState<ResearchTopic[]>([]);
  const [topicId, setTopicId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(false);
  const [searxngUrl, setSearxngUrl] = useState(() => localStorage.getItem("nexora.searxng.url") ?? "");
  const [fetchNote, setFetchNote] = useState("");
  const [aiNote, setAiNote] = useState("");
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => { refresh(); }, []);

  const provider: SearchProvider = useMemo(() => {
    if (searxngUrl.trim()) return new SearXngProvider(searxngUrl.trim());
    return new NoSearchProvider();
  }, [searxngUrl]);

  const topic = topics.find(t => t.id === topicId) ?? null;

  function refresh() { const list = notebook.list(); setTopics(list); }

  async function runSearch() {
    if (!query.trim()) return;
    setSearching(true); setSearchError(""); setResults([]);
    try {
      if (!(await provider.available())) { setSearchError(NO_WEB_SEARCH_MESSAGE); return; }
      const found = await provider.search(query.trim(), 10);
      setResults(found);
      if (found.length === 0) setSearchError("Nenhum resultado.");
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : "Falha na busca.");
    } finally { setSearching(false); }
  }

  async function addUrlSource(url: string, title: string, snippet?: string) {
    if (!topic) return;
    notebook.addSource(topic.id, { kind: "url" as SourceKind, title, url, excerpt: snippet });
    refresh(); setTopicId(topic.id);
  }

  async function fetchAndAdd() {
    if (!topic) return;
    const url = await dialog.prompt("URL da fonte");
    if (!url) return;
    const result = await fetchSourceText(url, async (u) => { const r = await appFetch(u); return { ok: r.ok, status: r.status, text: r.text }; });
    if (result.ok) {
      notebook.addSource(topic.id, { kind: "url", title: url, url, excerpt: result.text.slice(0, 2000) });
      setFetchNote("Fonte adicionada com trecho obtido. Marque como verificada após conferir.");
    } else {
      notebook.addSource(topic.id, { kind: "url", title: url, url, note: `Não foi possível obter conteúdo: ${result.error}` });
      setFetchNote(`Fonte adicionada sem trecho: ${result.error}. Nada foi inventado.`);
    }
    refresh();
  }

  async function aiSummarize() {
    if (!topic) return;
    setAiBusy(true); setAiNote("");
    try {
      const engine = new HybridEngine({ local: new LocalEngine(), mode: "local" });
      const sources = topic.sources.map(s => `- ${s.title}${s.url ? ` (${s.url})` : ""}${s.excerpt ? `: ${s.excerpt.slice(0, 500)}` : ""}`).join("\n");
      const result = await engine.generate(
        `Resuma as evidências registradas para a pergunta: "${topic.question || topic.title}".\n\n` +
        `Fontes registradas pelo usuário:\n${sources || "(nenhuma)"}\n\n` +
        `Regras: use APENAS o que está nas fontes acima. Se faltar evidência, diga "sem evidência suficiente". Não invente fatos, números nem URLs.`,
        [{ role: "system", content: "Você é um assistente de pesquisa rigoroso. Nunca invente fontes." }]
      );
      setAiNote(result.text);
    } catch (error) {
      setAiNote(""); setSearchError(error instanceof Error ? `Motor local indisponível: ${error.message}` : "Motor local indisponível.");
    } finally { setAiBusy(false); }
  }

  return (
    <div className="research">
      <div className="panel">
        <div className="panel-head"><b>Pesquisa</b><span className="muted small">caderno de evidências · sem provedor pago</span></div>

        <label className="field">Provedor de busca web (opcional, self-hosted gratuito)
          <input value={searxngUrl} placeholder="http://127.0.0.1:8080 (SearXNG)"
            onChange={e => { setSearxngUrl(e.target.value); localStorage.setItem("nexora.searxng.url", e.target.value); }} />
        </label>

        <div className="search-box wide"><Search size={14} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Pergunta ou termos de busca"
            onKeyDown={e => { if (e.key === "Enter") void runSearch(); }} />
          <button className="primary small" disabled={searching} onClick={runSearch}>Buscar</button>
        </div>
        {!searxngUrl && <p className="muted small">{NO_WEB_SEARCH_MESSAGE}</p>}
        {searchError && <div className="chat-error" role="alert"><b>Busca</b><span>{searchError}</span></div>}

        {results.length > 0 && (
          <div className="repo-list">
            {results.map((r, i) => (
              <div key={i} className="repo-row">
                <div><b>{r.title}</b><small>{r.url}</small><small className="muted">{r.snippet.slice(0, 180)}</small></div>
                <button className="small" disabled={!topic} onClick={() => void addUrlSource(r.url, r.title, r.snippet)}><Plus size={12} /> fonte</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="studio-grid">
        <div className="panel">
          <div className="panel-head"><b>Tópicos</b>
            <button className="small" onClick={async () => { const title = await dialog.prompt("Título do tópico"); if (title) { const t = notebook.create(title, query); refresh(); setTopicId(t.id); } }}><Plus size={13} /></button></div>
          <div className="project-list">
            {topics.length === 0 && <p className="muted small">Nenhum tópico.</p>}
            {topics.map(t => (
              <div key={t.id} className="project-row">
                <button className="project-name" onClick={() => setTopicId(t.id)}><b>{t.title}</b><small>{t.sources.length} fonte(s) · {t.findings.length} conclusão(ões)</small></button>
                <button className="small" onClick={async () => { if (await dialog.confirm("Apagar tópico?", { danger: true })) { notebook.remove(t.id); refresh(); if (topicId === t.id) setTopicId(null); } }}><Trash2 size={12} /></button>
              </div>
            ))}
          </div>
        </div>

        {topic && (
          <div className="panel">
            <div className="panel-head"><b>{topic.title}</b>
              <div className="row">
                <button className="small" onClick={async () => { const name = await dialog.prompt("Novo título", topic.title); if (name) { notebook.update(topic.id, { title: name }); refresh(); } }}>Renomear</button>
                <button className="small" onClick={fetchAndAdd}><Link2 size={12} /> Adicionar URL</button>
                <button className="small" onClick={() => download(`${topic.title}.md`, notebook.exportMarkdown(topic))}><Download size={12} /> MD</button>
                <button className="small" onClick={() => download(`${topic.title}.json`, notebook.exportJSON(topic))}><Download size={12} /> JSON</button>
                <button className="small" onClick={() => { notebook.update(topic.id, {}); refresh(); }}><RefreshCw size={12} /></button>
              </div></div>

            <label className="field">Pergunta de pesquisa
              <input defaultValue={topic.question} onBlur={e => { notebook.update(topic.id, { question: e.target.value }); refresh(); }} /></label>

            <h4><BookOpen size={13} /> Fontes ({topic.sources.length})</h4>
            {topic.sources.length === 0 && <p className="muted small">Nenhuma fonte. Nenhuma conclusão pode ser verificada.</p>}
            {topic.sources.map(s => (
              <div key={s.id} className="change-row">
                <div className="change-head"><b>{s.title}</b>
                  <button className={`small ${s.verified ? "ok-note" : ""}`} title="Verificado pelo usuário"
                    onClick={() => { notebook.setSourceVerified(topic.id, s.id, !s.verified); refresh(); }}>
                    <ShieldCheck size={12} /> {s.verified ? "verificada" : "não verificada"}</button>
                  <button className="small" onClick={() => { notebook.removeSource(topic.id, s.id); refresh(); }}><Trash2 size={12} /></button></div>
                {s.url && <small><a href={s.url} target="_blank" rel="noreferrer noopener">{s.url}</a></small>}
                {s.excerpt && <p className="muted small">{s.excerpt.slice(0, 400)}</p>}
                {s.note && <p className="warn-note small">{s.note}</p>}
              </div>
            ))}

            <h4>Perguntas</h4>
            <button className="small" onClick={async () => { const q = await dialog.prompt("Nova pergunta"); if (q) { notebook.addQuestion(topic.id, q); refresh(); } }}><Plus size={12} /> pergunta</button>
            {topic.questions.map(q => (
              <div key={q.id} className="change-row">
                <b>{q.text}</b> <small className="muted">({q.status})</small>
                {q.answer && <p className="muted small">{q.answer}</p>}
                <button className="small" onClick={async () => { const a = await dialog.prompt("Resposta", q.answer ?? ""); if (a !== null) { notebook.answerQuestion(topic.id, q.id, a, topic.sources.map(s => s.id)); refresh(); } }}>responder</button>
              </div>
            ))}

            <h4>Conclusões</h4>
            <button className="small" onClick={async () => { const f = await dialog.prompt("Conclusão"); if (f) { notebook.addFinding(topic.id, f, topic.sources.filter(s => s.verified).map(s => s.id), topic.sources.some(s => s.verified) ? "medium" : "unverified"); refresh(); } }}><Plus size={12} /> conclusão</button>
            {topic.findings.map(f => (
              <div key={f.id} className="change-row"><b>{f.text}</b><small className="muted"> · {f.confidence} · {f.sourceIds.length} fonte(s)</small></div>
            ))}

            <div className="row">
              <button className="primary small" disabled={aiBusy} onClick={aiSummarize}>Resumir com IA local (só usa fontes registradas)</button>
            </div>
            {aiNote && <pre className="diff-view">{aiNote}</pre>}
            {fetchNote && <p className="muted small">{fetchNote}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

function download(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
}
