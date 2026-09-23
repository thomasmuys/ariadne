import { useEffect, useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';
import type {
  ContainerCommand,
  ContainerView,
  DesktopBridge,
  MembershipCommand,
  MembershipEntry,
  NoteListEntry,
} from '../contracts/index.ts';
import { LoadingBoundary, PageHeading } from './boundaries.tsx';
import { containerHref, itemHref } from './routes.ts';

export function ContainerList() {
  const bridge: Partial<DesktopBridge> | undefined = window.ariadne;
  const [items, setItems] = useState<readonly ContainerView[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [type, setType] = useState<'project' | 'collection'>('project');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef<ContainerCommand | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!bridge?.listContainers || !bridge.onWorkspaceChange) return;
    const listContainers = bridge.listContainers;
    let active = true;
    listContainers().then(
      (value) => {
        if (active) {
          setItems(value);
          setState('ready');
        }
      },
      () => {
        if (active) setState('failed');
      },
    );
    const refresh = () =>
      listContainers().then(
        (value) => {
          if (active) {
            setItems(value);
            setState('ready');
          }
        },
        () => {
          if (active) setState('failed');
        },
      );
    const onChange = () => {
      void refresh();
    };
    const unsubscribe = bridge.onWorkspaceChange(onChange);
    window.addEventListener('focus', onChange);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('focus', onChange);
    };
  }, [bridge, attempt]);
  if (
    !bridge?.listContainers ||
    !bridge.onWorkspaceChange ||
    !bridge.executeContainer
  )
    return null;
  const { executeContainer, listContainers } = bridge;
  const create = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const command: ContainerCommand = pending.current ?? {
      kind: 'create',
      containerType: type,
      title: title.trim(),
      description,
      expectedRevision: 0,
      idempotencyKey: crypto.randomUUID(),
    };
    pending.current = command;
    setSaving(true);
    setMessage('Creating…');
    try {
      const result = await executeContainer(command);
      if (result.status === 'saved' || result.status === 'replayed') {
        pending.current = null;
        setTitle('');
        setDescription('');
        setMessage('Created.');
        setItems(await listContainers());
        heading.current?.focus();
      } else {
        if (result.status !== 'retryable') pending.current = null;
        setMessage(
          result.status === 'conflict'
            ? 'Project changed. Try again.'
            : result.reason,
        );
      }
    } catch {
      setMessage('Could not create the container. Retry.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <section aria-labelledby="containers-heading">
      <h2 id="containers-heading" tabIndex={-1} ref={heading}>
        Projects and collections
      </h2>
      {state === 'loading' && (
        <LoadingBoundary label="Loading projects and collections…" />
      )}
      {state === 'failed' && (
        <p role="alert">
          Could not load projects and collections.{' '}
          <button
            type="button"
            onClick={() => {
              setState('loading');
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {state === 'ready' && (
        <>
          {items.length === 0 ? (
            <p>No projects or collections yet.</p>
          ) : (
            <ul>
              {items.map((item) => (
                <li key={item.itemId}>
                  <a href={containerHref(item.itemId)}>{item.title}</a> ·{' '}
                  {item.type}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <form
        onSubmit={(event) => {
          void create(event);
        }}
      >
        <h3>Create a project or collection</h3>
        <label>
          Type{' '}
          <select
            value={type}
            onChange={(event) => {
              setType(event.target.value as 'project' | 'collection');
              pending.current = null;
            }}
          >
            <option value="project">Project</option>
            <option value="collection">Collection</option>
          </select>
        </label>
        <label>
          Title{' '}
          <input
            required
            maxLength={200}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              pending.current = null;
            }}
          />
        </label>
        <label>
          Description{' '}
          <textarea
            maxLength={10000}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              pending.current = null;
            }}
          />
        </label>
        <button type="submit" disabled={saving}>
          {saving ? 'Creating…' : pending.current ? 'Retry creation' : 'Create'}
        </button>
        {message && <p role="status">{message}</p>}
      </form>
    </section>
  );
}

export function ContainerPage({
  containerId,
}: {
  readonly containerId: string;
}) {
  const bridge: Partial<DesktopBridge> | undefined = window.ariadne;
  const [container, setContainer] = useState<ContainerView | null>(null);
  const [members, setMembers] = useState<readonly MembershipEntry[]>([]);
  const [notes, setNotes] = useState<readonly NoteListEntry[]>([]);
  const [state, setState] = useState<
    'loading' | 'ready' | 'missing' | 'failed'
  >('loading');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = useRef<MembershipCommand | null>(null);
  const pendingDelete = useRef<ContainerCommand | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const confirmationWasOpen = useRef(false);
  useEffect(() => {
    if (confirmDelete) {
      confirmationWasOpen.current = true;
      confirmButton.current?.focus();
    } else if (confirmationWasOpen.current) {
      confirmationWasOpen.current = false;
      deleteButton.current?.focus();
    }
  }, [confirmDelete]);
  useEffect(() => {
    if (
      state === 'ready' &&
      (document.activeElement === document.body ||
        document.activeElement === null)
    )
      heading.current?.focus();
  }, [state]);
  useEffect(() => {
    if (
      !bridge?.readContainer ||
      !bridge.listMembers ||
      !bridge.listNotes ||
      !bridge.onWorkspaceChange ||
      !bridge.onNoteChange
    )
      return;
    const { readContainer, listMembers, listNotes } = bridge;
    let active = true;
    const load = async () => {
      try {
        const [read, listed, available] = await Promise.all([
          readContainer(containerId),
          listMembers(containerId),
          listNotes(),
        ]);
        if (!active) return;
        if (read.status === 'missing') {
          setState('missing');
          return;
        }
        setContainer(read.container);
        setMembers(listed);
        setNotes(available);
        setState('ready');
      } catch {
        if (active) setState('failed');
      }
    };
    void load();
    const unsubscribe = bridge.onWorkspaceChange((change) => {
      if (change.containerId === containerId) void load();
    });
    const unsubscribeNotes = bridge.onNoteChange(() => {
      void load();
    });
    const onFocus = () => {
      void load();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      unsubscribe();
      unsubscribeNotes();
      window.removeEventListener('focus', onFocus);
    };
  }, [bridge, containerId, attempt]);
  if (
    !bridge?.readContainer ||
    !bridge.listMembers ||
    !bridge.listNotes ||
    !bridge.onWorkspaceChange ||
    !bridge.onNoteChange ||
    !bridge.readMembership ||
    !bridge.executeMembership
  )
    return <p>This workspace is unavailable.</p>;
  const { readMembership, executeMembership, listMembers, readContainer } =
    bridge;
  if (state === 'loading')
    return <LoadingBoundary label="Loading container…" />;
  if (state === 'missing')
    return (
      <>
        <PageHeading>Container unavailable</PageHeading>
        <p>This project or collection could not be found.</p>
        <a href="#/">Return to Workspace</a>
      </>
    );
  if (state === 'failed')
    return (
      <>
        <PageHeading>Could not load container</PageHeading>
        <button
          type="button"
          onClick={() => {
            setState('loading');
            setAttempt((value) => value + 1);
          }}
        >
          Retry
        </button>
        <p>
          <a href="#/">Return to Workspace</a>
        </p>
      </>
    );
  const change = async (kind: 'add' | 'remove', memberId: string) => {
    if (saving) return;
    setSaving(true);
    setMessage(kind === 'add' ? 'Adding note…' : 'Removing note…');
    try {
      const retry =
        pending.current?.kind === kind && pending.current.memberId === memberId
          ? pending.current
          : null;
      const command: MembershipCommand = retry ?? {
        kind,
        containerId,
        memberId,
        expectedRevision: (await readMembership(containerId, memberId))
          .revision,
        idempotencyKey: crypto.randomUUID(),
      };
      pending.current = command;
      const result = await executeMembership(command);
      if (result.status === 'saved' || result.status === 'replayed') {
        pending.current = null;
        setMembers(await listMembers(containerId));
        setMessage(kind === 'add' ? 'Note added.' : 'Note removed.');
        heading.current?.focus();
      } else {
        if (result.status !== 'retryable') pending.current = null;
        setMessage(
          result.status === 'conflict'
            ? 'Membership changed. Try again.'
            : result.reason,
        );
      }
    } catch {
      setMessage('Could not change membership. Retry.');
    } finally {
      setSaving(false);
    }
  };
  const deleteProject = async () => {
    if (
      saving ||
      !container ||
      container.type !== 'project' ||
      !bridge.executeContainer
    )
      return;
    const command: ContainerCommand = pendingDelete.current ?? {
      kind: 'delete',
      itemId: container.itemId,
      expectedRevision: container.revision,
      idempotencyKey: crypto.randomUUID(),
    };
    pendingDelete.current = command;
    setSaving(true);
    setMessage('Deleting project…');
    try {
      const result = await bridge.executeContainer(command);
      if (result.status === 'saved' || result.status === 'replayed') {
        pendingDelete.current = null;
        window.location.hash = '#/';
        document.getElementById('content')?.focus();
        return;
      }
      if (result.status !== 'retryable') pendingDelete.current = null;
      if (result.status === 'conflict') {
        setMessage('Project changed. Review it and try again.');
        const refreshed = await readContainer(containerId);
        if (refreshed.status === 'ready') setContainer(refreshed.container);
        else setState('missing');
      } else setMessage(result.reason);
    } catch {
      setMessage('Could not delete the project. Retry.');
    } finally {
      setSaving(false);
    }
  };
  const attached = new Set(members.map((entry) => entry.membership.memberId));
  const available = notes.filter(
    (entry) => entry.status === 'ready' && !attached.has(entry.note.itemId),
  );
  return (
    <article>
      <p>
        <a href="#/">Workspace</a>
      </p>
      <p className="eyebrow">{container?.type}</p>
      <h1 tabIndex={-1} ref={heading}>
        {container?.title}
      </h1>
      {container?.description && <p>{container.description}</p>}
      <section aria-labelledby="member-heading">
        <h2 id="member-heading">Items</h2>
        {members.length === 0 ? (
          <p>No items in this {container?.type} yet.</p>
        ) : (
          <ul>
            {members.map((entry) => (
              <li key={entry.membership.memberId}>
                {entry.type === 'note' ? (
                  <a href={itemHref(entry.membership.memberId)}>
                    {entry.title}
                  </a>
                ) : (
                  <span>
                    {entry.title} · {entry.type}
                  </span>
                )}{' '}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    void change('remove', entry.membership.memberId);
                  }}
                >
                  Remove from {container?.type}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (selected) void change('add', selected);
        }}
      >
        <label>
          Add an existing note{' '}
          <select
            value={selected}
            onChange={(event) => {
              setSelected(event.target.value);
              pending.current = null;
            }}
          >
            <option value="">Choose a note</option>
            {available.map(
              (entry) =>
                entry.status === 'ready' && (
                  <option key={entry.note.itemId} value={entry.note.itemId}>
                    {entry.note.title}
                  </option>
                ),
            )}
          </select>
        </label>
        <button type="submit" disabled={!selected || saving}>
          {saving ? 'Updating…' : pending.current ? 'Retry update' : 'Add note'}
        </button>
        {available.length === 0 && (
          <p>
            All available notes are already here, or there are no notes yet.
          </p>
        )}
      </form>
      {message && <p role="status">{message}</p>}
      {container?.type === 'project' && bridge.executeContainer && (
        <section aria-labelledby="delete-project-heading">
          <h2 id="delete-project-heading">Delete project</h2>
          <p>
            Its notes remain in the workspace and in other projects. This
            project can be restored.
          </p>
          {confirmDelete ? (
            <div>
              <p>Delete {container.title}?</p>
              <button
                type="button"
                ref={confirmButton}
                disabled={saving}
                onClick={() => {
                  void deleteProject();
                }}
              >
                {saving
                  ? 'Deleting…'
                  : pendingDelete.current
                    ? 'Retry deletion'
                    : 'Confirm delete'}
              </button>{' '}
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setConfirmDelete(false);
                  pendingDelete.current = null;
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              ref={deleteButton}
              disabled={saving}
              onClick={() => {
                setConfirmDelete(true);
              }}
            >
              Delete project…
            </button>
          )}
        </section>
      )}
    </article>
  );
}
