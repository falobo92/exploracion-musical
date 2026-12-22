import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  label?: string;
  onReset?: () => void;
}

interface State {
  error: Error | null;
}

/**
 * Impide que cualquier error puntual de renderizado desmonte toda la app y deje la pantalla en negro.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[atlas:ui${this.props.label ? `:${this.props.label}` : ''}]`, error, info.componentStack);
  }

  reset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="grid h-full min-h-[260px] place-items-center bg-paper p-6 text-ink">
        <div className="w-full max-w-[440px]">
          <h2 className="title text-[28px] text-ink">Algo falló en la interfaz</h2>
          <p className="selectable mt-2 text-[14px] leading-relaxed text-ink-2">
            {this.state.error.message || 'Ocurrió un error inesperado al mostrar esta sección.'}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.reset}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-accent px-4 text-[14px] font-medium text-accent-ink hover:bg-accent-strong"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-line-2 px-4 text-[14px] font-medium text-ink hover:border-ink-3 hover:bg-sunken"
            >
              Recargar app
            </button>
          </div>
        </div>
      </div>
    );
  }
}
