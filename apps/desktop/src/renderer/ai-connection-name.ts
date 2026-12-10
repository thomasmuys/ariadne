import {
  CONNECTION_DEFAULT_NAMES,
  ConnectionName,
  isAddedConnection,
  MAX_CONNECTION_NAME_CHARS,
  type ConnectionId,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import {
  nameOf,
  onConnectionNames,
  renameConnection,
} from './connection-names.ts';
import { el } from './dom.ts';

/**
 * The field in Settings › AI › Connections where the user names a
 * connection, as every model picker shows it. It saves on Enter and when
 * left (never on `change`, which a redraw can swallow); Escape and an
 * empty name put back what was there, or the tool's own name. An added
 * connection always keeps a name of its own.
 */
export function connectionNameField(
  api: Pick<AriadneBridge, 'call'>,
  id: ConnectionId,
): { element: HTMLElement; stop: () => void } {
  /** What an empty name stands for: the tool's own, or the name it has. */
  const fallback = () =>
    isAddedConnection(id) ? nameOf(id) : CONNECTION_DEFAULT_NAMES[id];
  const input = el('input', {
    type: 'text',
    className: 'field ai-sub-rename',
    id: `connection-name-${id}`,
    maxLength: MAX_CONNECTION_NAME_CHARS,
    placeholder: fallback(),
    value: nameOf(id),
  });
  const status = el('span', {
    className: 'ai-sub-rename-error',
    id: `connection-name-${id}-error`,
  });
  status.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', status.id);
  /** The name on its way, so Enter and then leaving send it once. */
  let sending: string | undefined;

  async function save(): Promise<void> {
    const parsed = ConnectionName.safeParse(input.value);
    // Empty puts the tool's own name back, which is no name of the user's.
    const typed = (parsed.success && parsed.data) || fallback();
    if (typed === nameOf(id) || typed === sending) {
      if (typed === nameOf(id)) input.value = typed;
      return;
    }
    sending = typed;
    try {
      await renameConnection(
        api,
        id,
        !isAddedConnection(id) && typed === CONNECTION_DEFAULT_NAMES[id]
          ? ''
          : typed,
      );
      status.textContent = '';
      if (document.activeElement !== input) input.value = nameOf(id);
    } catch {
      // What was typed stays, to try again.
      status.textContent = 'Not saved; try again';
    } finally {
      sending = undefined;
    }
  }

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void save();
    } else if (event.key === 'Escape') {
      input.value = nameOf(id);
    }
  });
  input.addEventListener('blur', () => void save());
  // Renamed in another window: not under the user's hand while they type.
  const stop = onConnectionNames(() => {
    if (document.activeElement !== input) input.value = nameOf(id);
  });

  const element = el(
    'div',
    { className: 'ai-sub-name-field' },
    el('label', { htmlFor: input.id, textContent: 'Name in model pickers' }),
    input,
    status,
  );
  return { element, stop: () => void stop() };
}
