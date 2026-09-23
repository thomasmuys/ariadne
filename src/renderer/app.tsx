import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ErrorBoundary,
  LoadingBoundary,
  PageHeading,
  RecoveryNotice,
} from './boundaries.tsx';
import {
  currentNavigation,
  rememberItemOrigin,
  itemHref,
  parseRoute,
  subscribeToRoute,
} from './routes.ts';
import { Shell } from './shell.tsx';
import { recoveryId, welcomeId } from './sample-workspace.ts';
import type { ItemReader, ItemView } from './sample-workspace.ts';
import { EditorProof, editorProofId } from './editor/proof.tsx';
import { NoteEditor, NoteUnloadGuard } from './editor/note.tsx';
import { NoteList } from './editor/note-list.tsx';
import { ContainerList, ContainerPage } from './containers.tsx';

type ReadState =
  | { readonly kind: 'loading'; readonly focus: boolean }
  | { readonly kind: 'failed' }
  | { readonly kind: 'loaded'; readonly item: ItemView | null };

function Unavailable() {
  return (
    <>
      <PageHeading>Item unavailable</PageHeading>
      <p>This link cannot open an item.</p>
      <a href="#/">Return to Workspace</a>
    </>
  );
}

function ItemPage({
  itemId,
  reader,
}: {
  readonly itemId: string;
  readonly reader: ItemReader;
}) {
  const [state, setState] = useState<ReadState>({
    kind: 'loading',
    focus: false,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    // Catch synchronous adapter throws as well as rejected reads. Late results
    // from a previous route cannot replace the current item, even if it ignores abort.
    void Promise.resolve()
      .then(() =>
        controller.signal.aborted
          ? null
          : reader.readItem(itemId, controller.signal),
      )
      .then(
        (item) => {
          if (!controller.signal.aborted) setState({ kind: 'loaded', item });
        },
        () => {
          if (!controller.signal.aborted) setState({ kind: 'failed' });
        },
      );
    return () => {
      controller.abort();
    };
  }, [itemId, reader, attempt]);

  if (state.kind === 'loading')
    return <LoadingBoundary label="Loading item…" focusOnMount={state.focus} />;
  if (state.kind === 'failed')
    return (
      <RecoveryNotice
        onRetry={() => {
          setState({ kind: 'loading', focus: true });
          setAttempt(attempt + 1);
        }}
      />
    );
  if (!state.item) return <Unavailable />;
  return (
    <article>
      <p className="eyebrow">Sample note · Read-only</p>
      <PageHeading>{state.item.title}</PageHeading>
      <p className="writing">{state.item.text}</p>
      <a href="#/">Return to Workspace</a>
    </article>
  );
}

export function App({ reader }: { readonly reader: ItemReader }) {
  const { hash, returnHref } = useSyncExternalStore(
    subscribeToRoute,
    currentNavigation,
  );
  const route = parseRoute(hash);
  const editorActive = route.kind === 'item' && route.itemId === editorProofId;

  return (
    <>
      <NoteUnloadGuard />
      <a
        className="skip-link"
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('content')?.focus();
        }}
      >
        Skip to content
      </a>
      <Shell workspaceCurrent={route.kind === 'workspace'} />
      <main id="content" tabIndex={-1}>
        <ErrorBoundary key={hash}>
          {route.kind === 'workspace' ? (
            <>
              <p className="eyebrow">Your personal workspace</p>
              <PageHeading returnHref={returnHref}>Workspace</PageHeading>
              <p className="writing">
                A quiet place for your notes and projects.
              </p>
              <NoteList />
              <ContainerList />
              <section aria-labelledby="sample-heading">
                <h2 id="sample-heading">Explore a sample</h2>
                <p>These examples do not use or save personal content.</p>
                <ul>
                  <li>
                    <a
                      href={itemHref(editorProofId)}
                      onClick={() => {
                        rememberItemOrigin(itemHref(editorProofId));
                      }}
                    >
                      Try the editor sample
                    </a>
                    <p>
                      Write, paste, and explore tables with disposable sample
                      text.
                    </p>
                  </li>
                  <li>
                    <a
                      href={itemHref(welcomeId)}
                      onClick={() => {
                        rememberItemOrigin(itemHref(welcomeId));
                      }}
                    >
                      A place to begin
                    </a>
                  </li>
                  <li>
                    <a
                      href={itemHref(recoveryId)}
                      onClick={() => {
                        rememberItemOrigin(itemHref(recoveryId));
                      }}
                    >
                      Open recovery example
                    </a>
                    <p>
                      This example pauses once with an error. Choose Retry to
                      reopen it.
                    </p>
                  </li>
                </ul>
              </section>
            </>
          ) : route.kind === 'container' ? (
            <ContainerPage
              key={route.containerId}
              containerId={route.containerId}
            />
          ) : editorActive ? null : route.kind === 'item' &&
            window.ariadne &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
              route.itemId,
            ) ? (
            <NoteEditor key={route.itemId} itemId={route.itemId} />
          ) : route.kind === 'item' ? (
            <ItemPage
              key={route.itemId}
              itemId={route.itemId}
              reader={reader}
            />
          ) : (
            <Unavailable />
          )}
        </ErrorBoundary>
        <EditorProof active={editorActive} />
      </main>
    </>
  );
}
