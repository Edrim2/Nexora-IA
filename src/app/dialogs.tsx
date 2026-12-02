import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * Diálogos NÃO-bloqueantes + toasts.
 * Substitui `window.alert/confirm/prompt` (que travam a thread e o app no Android).
 * Nenhum `alert()`/`confirm()`/`prompt()` nativo.
 */

export interface DialogApi {
  /** Não-bloqueante. */
  toast(message: string, kind?: "info" | "ok" | "warn" | "error"): void;
  /** Promise; não bloqueia a UI. */
  confirm(message: string, options?: { title?: string; danger?: boolean }): Promise<boolean>;
  /** Promise; não bloqueia a UI. `null` = cancelado. */
  prompt(message: string, defaultValue?: string, options?: { title?: string; placeholder?: string }): Promise<string | null>;
  /** Não-bloqueante. */
  alert(message: string, kind?: "info" | "ok" | "warn" | "error"): void;
}

const DialogContext = createContext<DialogApi | null>(null);

interface ConfirmState { message: string; title?: string; danger?: boolean; resolve: (v: boolean) => void; }
interface PromptState { message: string; defaultValue: string; title?: string; placeholder?: string; resolve: (v: string | null) => void; value: string; }
interface ToastItem { id: number; message: string; kind: "info" | "ok" | "warn" | "error"; }

let toastSeq = 0;

export function DialogProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [promptState, setPromptState] = useState<PromptState | null>(null);
  const timers = useRef<number[]>([]);

  const dismiss = useCallback((id: number) => setToasts(prev => prev.filter(t => t.id !== id)), []);

  const toast = useCallback((message: string, kind: ToastItem["kind"] = "info") => {
    const id = ++toastSeq;
    setToasts(prev => [...prev.slice(-4), { id, message: String(message).slice(0, 400), kind }]);
    const timer = window.setTimeout(() => dismiss(id), 4200);
    timers.current.push(timer);
    return id;
  }, [dismiss]);

  const alert = useCallback((message: string, kind: ToastItem["kind"] = "info") => { toast(message, kind); }, [toast]);

  const confirmFn = useCallback((message: string, options?: { title?: string; danger?: boolean }) =>
    new Promise<boolean>(resolve => { setConfirmState({ message, title: options?.title, danger: options?.danger, resolve }); }), []);

  const promptFn = useCallback((message: string, defaultValue = "", options?: { title?: string; placeholder?: string }) =>
    new Promise<string | null>(resolve => {
      setPromptState({ message, defaultValue, title: options?.title, placeholder: options?.placeholder, resolve, value: defaultValue });
    }), []);

  const api = useMemo<DialogApi>(() => ({ toast, alert, confirm: confirmFn, prompt: promptFn }), [toast, alert, confirmFn, promptFn]);

  return (
    <DialogContext.Provider value={api}>
      {children}

      {toasts.length > 0 && (
        <div className="toast-stack" aria-live="polite" role="status">
          {toasts.map(t => (
            <div key={t.id} className={`toast ${t.kind}`}>
              <span>{t.message}</span>
              <button className="small" onClick={() => dismiss(t.id)} aria-label="Fechar">✕</button>
            </div>
          ))}
        </div>
      )}

      {confirmState && (
        <Modal title={confirmState.title ?? "Confirmar"} onClose={() => { confirmState.resolve(false); setConfirmState(null); }}>
          <p className="muted">{confirmState.message}</p>
          <div className="row modal-actions">
            <button onClick={() => { confirmState.resolve(false); setConfirmState(null); }}>Cancelar</button>
            <button className={confirmState.danger ? "danger" : "primary"}
              onClick={() => { confirmState.resolve(true); setConfirmState(null); }}>Confirmar</button>
          </div>
        </Modal>
      )}

      {promptState && (
        <Modal title={promptState.title ?? "Informe um valor"} onClose={() => { promptState.resolve(null); setPromptState(null); }}>
          <p className="muted small">{promptState.message}</p>
          <input className="input" autoFocus value={promptState.value}
            placeholder={promptState.placeholder ?? ""}
            onChange={e => setPromptState(prev => prev ? { ...prev, value: e.target.value } : prev)}
            onKeyDown={e => {
              if (e.key === "Enter") { promptState.resolve(promptState.value); setPromptState(null); }
              if (e.key === "Escape") { promptState.resolve(null); setPromptState(null); }
            }} />
          <div className="row modal-actions">
            <button onClick={() => { promptState.resolve(null); setPromptState(null); }}>Cancelar</button>
            <button className="primary" onClick={() => { promptState.resolve(promptState.value); setPromptState(null); }}>OK</button>
          </div>
        </Modal>
      )}
    </DialogContext.Provider>
  );
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="modal-scrim" role="dialog" aria-modal="true" aria-label={title}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal">
        <div className="panel-head"><b>{title}</b><button className="small" onClick={onClose} aria-label="Fechar">✕</button></div>
        {children}
      </div>
    </div>
  );
}

export function useDialog(): DialogApi {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error("useDialog fora de DialogProvider");
  return ctx;
}
