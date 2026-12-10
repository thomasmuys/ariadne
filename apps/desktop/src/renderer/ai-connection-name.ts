import {
  CONNECTION_DEFAULT_NAMES,
  ConnectionName,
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
 * empty name put back what was there, or the tool's own name.
 */
export function connectionNameField(
  api: Pick<AriadneBridge, 'call'>,
  id: ConnectionId,
): HTMLElement {
  const input = el('input', {
    type: 'text',
    className: 'field ai-sub-rename',
    id: `connection-name-${id}`,
    maxLength: MAX_CONNECTION_NAME_CHARS,
    placeholder: CONNECTION_DEFAULT_NAMES[id],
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
    const typed =
      (parsed.success && parsed.data) || CONNECTION_DEFAULT_NAMES[id];
    if (typed === nameOf(id) || typed === sending) {
      if (typed === nameOf(id)) input.value = typed;
      return;
    }
    sending = typed;
    try {
      await renameConnection(
        api,
        id,
        typed === CONNECTION_DEFAULT_NAMES[id] ? '' : typed,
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
  onConnectionNames(() => {
    if (document.activeElement !== input) input.value = nameOf(id);
  });

  return el(
    'div',
    { className: 'ai-sub-name-field' },
    el('label', { htmlFor: input.id, textContent: 'Name in model pickers' }),
    input,
    status,
  );
}
