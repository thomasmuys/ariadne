import { Component, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function PageHeading({
  children,
  returnHref = null,
}: {
  readonly children: ReactNode;
  readonly returnHref?: string | null;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const currentHeading = heading.current;
    const main = currentHeading?.closest('main');
    const returnLink = () =>
      returnHref && main
        ? Array.from(main.querySelectorAll<HTMLAnchorElement>('a[href]')).find(
            (candidate) => candidate.getAttribute('href') === returnHref,
          )
        : undefined;
    const link = returnLink();
    (link ?? currentHeading)?.focus();
    if (!returnHref || link || !main || !currentHeading) return;

    // A personal note row can arrive after the Workspace heading. Restore to
    // that row only while the user is still waiting on the heading; a later
    // list refresh must not pull focus away from their next action or caret.
    const observer = new MutationObserver(() => {
      if (document.activeElement !== currentHeading) {
        observer.disconnect();
        return;
      }
      const loadedLink = returnLink();
      if (loadedLink) {
        observer.disconnect();
        loadedLink.focus();
      }
    });
    observer.observe(main, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
    };
  }, [returnHref]);
  return (
    <h1 ref={heading} tabIndex={-1}>
      {children}
    </h1>
  );
}

export function LoadingBoundary({
  label,
  focusOnMount = false,
}: {
  readonly label: string;
  readonly focusOnMount?: boolean;
}) {
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focusOnMount) status.current?.focus();
  }, [focusOnMount]);
  return (
    <p
      ref={status}
      role="status"
      aria-live="polite"
      tabIndex={focusOnMount ? -1 : undefined}
    >
      {label}
    </p>
  );
}

export function RecoveryNotice({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <section aria-labelledby="recovery-heading">
      <PageHeading>
        <span id="recovery-heading">This page could not be loaded</span>
      </PageHeading>
      <p role="alert">Please try again. Your content has not been changed.</p>
      <button type="button" onClick={onRetry}>
        Retry
      </button>
      <p>
        <a href="#/">Return to Workspace</a>
      </p>
    </section>
  );
}

export class ErrorBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean; readonly attempt: number }
> {
  override state = { failed: false, attempt: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (this.state.failed)
      return (
        <RecoveryNotice
          onRetry={() => {
            this.setState(({ attempt }) => ({
              failed: false,
              attempt: attempt + 1,
            }));
          }}
        />
      );
    return <div key={this.state.attempt}>{this.props.children}</div>;
  }
}
