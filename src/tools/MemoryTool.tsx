import { useEffect, useState } from "react";
import { BrainCircuit, Plus, RefreshCw, Trash2 } from "lucide-react";

import { useDialog } from "../app/dialogs.tsx";
import { StorageService } from "../storage/StorageService.ts";
import {
  applySuggestionToProfile,
  loadPendingSuggestions,
  normalizeMemoryText,
  removePendingSuggestion,
  type MemorySuggestion,
  type MemorySuggestionKind
} from "../storage/autoMemory.ts";
import { clearFacts, loadFacts, removeFact, saveFact } from "../chat/memory.ts";

const storage = new StorageService();

const KIND_LABEL: Record<MemorySuggestionKind, string> = {
  name: "Nome",
  preference: "Preferência",
  fact: "Fato"
};

/**
 * Tela de memória: perfil editável + sugestões que a NEXORA aprendeu sozinha
 * durante as conversas (aceitar/editar/descartar) + fatos salvos por /lembrar.
 */
export default function MemoryTool(props: { onPendingChange?: (count: number) => void }) {
  const dialog = useDialog();
  const [name, setName] = useState("");
  const [preferences, setPreferences] = useState("");
  const [facts, setFacts] = useState("");
  const [suggestions, setSuggestions] = useState<MemorySuggestion[]>([]);
  const [chatFacts, setChatFacts] = useState<string[]>([]);
  const [newFact, setNewFact] = useState("");
  const [status, setStatus] = useState("");

  function refresh() {
    const profile = storage.loadProfile();
    setName(profile.name);
    setPreferences(profile.preferences);
    setFacts(profile.facts);
    const pending = loadPendingSuggestions();
    setSuggestions(pending);
    props.onPendingChange?.(pending.length);
    setChatFacts(loadFacts());
  }

  useEffect(() => { refresh(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  function saveProfile() {
    const ok = storage.saveProfile({ name, preferences, facts });
    setStatus(ok ? "Memória salva no dispositivo." : "Não foi possível salvar (armazenamento cheio).");
    refresh();
  }

  function accept(suggestion: MemorySuggestion, textOverride?: string) {
    const text = normalizeMemoryText(textOverride ?? suggestion.text);
    if (!text) return;
    const current = storage.loadProfile();
    const updated = applySuggestionToProfile(current, { kind: suggestion.kind, text });
    const ok = storage.saveProfile(updated);
    removePendingSuggestion(suggestion.id);
    setStatus(ok
      ? `Memória guardada: ${text}`
      : "Não foi possível salvar (armazenamento cheio).");
    refresh();
  }

  async function editSuggestion(suggestion: MemorySuggestion) {
    const edited = await dialog.prompt("Editar memória antes de guardar", suggestion.text);
    if (edited === null) return;
    if (!edited.trim()) {
      setStatus("Nada foi guardado (texto vazio).");
      return;
    }
    accept(suggestion, edited);
  }

  function discard(suggestion: MemorySuggestion) {
    removePendingSuggestion(suggestion.id);
    setStatus("Sugestão descartada.");
    refresh();
  }

  function addChatFact() {
    const clean = newFact.trim();
    if (!clean) return;
    try {
      saveFact(clean);
      setNewFact("");
      setStatus("Fato guardado na memória do chat.");
      refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Não foi possível guardar o fato.");
    }
  }

  return (
    <div className="panel memory-panel">
      <div className="panel-head">
        <b>Memória</b>
        <span className="muted small">fica só no dispositivo · a IA usa no system prompt</span>
        <button className="small" onClick={refresh} title="Recarregar"><RefreshCw size={13} /></button>
      </div>

      <p className="muted small">
        A NEXORA aprende automaticamente durante a conversa, mas <b>nada entra no perfil sem você revisar</b>.
        As sugestões novas aparecem abaixo para aceitar, editar ou descartar.
      </p>

      <div className="panel-head"><b>Perfil</b></div>
      <label className="field">Nome
        <input value={name} onChange={event => setName(event.target.value)}
          placeholder="Como a NEXORA deve te chamar" maxLength={80} />
      </label>
      <label className="field">Preferências
        <textarea className="input" rows={3} value={preferences}
          onChange={event => setPreferences(event.target.value)}
          placeholder="Ex.: prefiro respostas curtas; gosto de exemplos em TypeScript" />
      </label>
      <label className="field">Fatos
        <textarea className="input" rows={4} value={facts}
          onChange={event => setFacts(event.target.value)}
          placeholder="Ex.: moro em São Paulo; meu projeto é a NEXORA" />
      </label>
      <div className="row">
        <button className="primary small" onClick={saveProfile}><BrainCircuit size={13} /> Salvar memória</button>
        {status && <small className="ok-note">{status}</small>}
      </div>

      <div className="panel-head" style={{ marginTop: 18 }}>
        <b>Sugestões automáticas</b>
        <span className="muted small">{suggestions.length} pendente(s)</span>
      </div>
      {suggestions.length === 0 && (
        <p className="muted small">Nenhuma sugestão pendente. Converse normalmente e o que for durável aparece aqui.</p>
      )}
      {suggestions.map(suggestion => (
        <div key={suggestion.id} className="change-row memory-suggestion">
          <div className="change-head">
            <span className="memory-kind">{KIND_LABEL[suggestion.kind]}</span>
            <b>{suggestion.text}</b>
          </div>
          <div className="row">
            <button className="primary small" onClick={() => accept(suggestion)}>Guardar</button>
            <button className="small" onClick={() => void editSuggestion(suggestion)}>Editar</button>
            <button className="small" onClick={() => discard(suggestion)}><Trash2 size={12} /> Descartar</button>
          </div>
        </div>
      ))}

      <div className="panel-head" style={{ marginTop: 18 }}>
        <b>Fatos guardados pelo chat (/lembrar)</b>
        <span className="muted small">{chatFacts.length} fato(s)</span>
      </div>
      <div className="row wrap">
        <input className="input inline" value={newFact} onChange={event => setNewFact(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addChatFact(); } }}
          placeholder="Adicionar fato manualmente" maxLength={300} />
        <button className="small" disabled={!newFact.trim()} onClick={addChatFact}><Plus size={12} /> Adicionar</button>
        {chatFacts.length > 0 && (
          <button className="danger small" onClick={async () => {
            if (await dialog.confirm("Apagar todos os fatos guardados pelo /lembrar?", { danger: true })) {
              clearFacts(); setStatus("Fatos do chat apagados."); refresh();
            }
          }}><Trash2 size={12} /> Limpar todos</button>
        )}
      </div>
      {chatFacts.length === 0 && <p className="muted small">Nenhum fato do chat. Use /lembrar &lt;fato&gt; na conversa ou adicione acima.</p>}
      {chatFacts.map((fact, index) => (
        <div key={`${fact}-${index}`} className="change-row">
          <div className="change-head">
            <span>{fact}</span>
            <button className="small" aria-label="Remover fato" onClick={() => { removeFact(fact); refresh(); }}>
              <Trash2 size={12} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
