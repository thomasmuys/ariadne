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
    const link = returnHref
      ? Array.from(document.querySelectorAll<HTMLAnchorElement>('main a')).find(
          (candidate) => candidate.getAttribute('href') === returnHref,
        )
      : undefined;
    (link ?? heading.current)?.focus();
  }, [returnHref]);
  return (
    <h1 ref={heading} tabIndex={-1}>
      {children}
    </h1>
  );
}

export function LoadingBoundary({ label }: { readonly label: string }) {
  return (
    <p role="status" aria-live="polite">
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
