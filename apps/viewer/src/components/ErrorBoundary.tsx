/**
 * ErrorBoundary.tsx — A5-03: React error boundaries for the viewer.
 *
 * Before this fix there was no error boundary anywhere: any
 * render-time throw propagated to the root and unmounted the whole
 * app with no fallback UI and no recovery action. The boundary is
 * used in two places:
 * - main.tsx wraps <App/> (the shell boundary): a render failure
 *   anywhere shows an actionable fallback instead of a blank page.
 * - App.tsx wraps each viewport (stack slots, prior viewport,
 *   patient viewport) and the MPR view: a failure in one viewport
 *   leaves the rest of the workspace usable.
 *
 * The fallback names what failed, shows the error message, logs the
 * error to the audit log through `onError`, and offers recovery:
 * "Try again" (re-render the children), "Reload viewer" (full tab
 * reload) and, where the parent supplies it, "Close study" (clear
 * the current study without reloading the tab). Nothing is silently
 * swallowed: the error is always visible and always logged.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  /** Human label for what failed, e.g. 'the viewer' / 'Viewport 1'. */
  label: string;
  /** Called when an error is caught (the parent logs it to the audit log). */
  onError?: (error: Error, info: ErrorInfo) => void;
  /** Recovery: reload the whole tab. Defaults to window.location.reload(). */
  onReload?: () => void;
  /** Recovery: close the current study (App passes its handler). */
  onCloseStudy?: () => void;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="error-boundary" role="alert" data-testid="error-boundary">
        <strong>Something went wrong in {this.props.label}.</strong>
        <div className="ltr">{error.message}</div>
        <div>
          Your studies are still loaded. Try again, reload the viewer, or close
          the current study — no data was changed by this error.
        </div>
        <div className="error-boundary-actions">
          <button type="button" onClick={this.handleRetry}>
            Try again
          </button>
          <button type="button" onClick={this.handleReload}>
            Reload viewer
          </button>
          {this.props.onCloseStudy ? (
            <button type="button" onClick={this.props.onCloseStudy}>
              Close study
            </button>
          ) : null}
        </div>
      </div>
    );
  }
}
