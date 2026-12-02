import { Component, type ErrorInfo, type ReactNode } from "react";
import { redactSecrets } from "../devintelligence/secrets.ts";

/**
 * ErrorBoundary: um erro de render em uma seção NÃO derruba o app inteiro.
 * Mostra mensagem honesta + botão de retry. Nenhum segredo vaza.
 */
interface ErrorBoundaryProps {
  children: ReactNode;
  /** Nome da seção para mensagem. */
  label?: string;
  /** Chamado quando há erro. */
  onError?: (error: Error) => void;
  /** `key` para resetar ao trocar de seção. */
  resetKey?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error);
    // Nunca loga segredo; nunca lança.
    try {
      console.error(`[nexora] erro em ${this.props.label ?? "app"}:`, redactSecrets(error.message), info.componentStack?.slice(0, 500));
    } catch { /* noop */ }
  }

  componentDidUpdate(prev: ErrorBoundaryProps): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  reset = (): void => { this.setState({ error: null }); };

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="panel error-boundary" role="alert">
          <b>Não foi possível renderizar {this.props.label ?? "esta seção"}.</b>
          <span className="muted small">{redactSecrets(this.state.error.message)}</span>
          <div className="row">
            <button className="primary small" onClick={this.reset}>Tentar novamente</button>
          </div>
          <small className="muted">O resto do app continua funcionando. Nada foi perdido.</small>
        </div>
      );
    }
    return this.props.children;
  }
}
