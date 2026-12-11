import type { DownloadsState } from '../../browser-tabs/downloads.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { newerState } from './tab-display.ts';

/**
 * Settings > Browser's downloads folder: where it is, Change folder… and,
 * once another was chosen, a way back to the system's Downloads folder.
 * Follows changes from other windows; the buttons stay in place, so a
 * change never moves the one being pressed.
 */
export function mountDownloadsSetting(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'getDownloads' | 'onDownloads' | 'downloadAction'>,
): SettingsPart {
  let state: DownloadsState | undefined;
  const folder = el('p', { className: 'settings-download-folder' });
  const note = el('p', { className: 'settings-intro' });
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  const send = (type: 'choose-folder' | 'default-folder') => {
    message.hidden = true;
    api.downloadAction({ type }).catch((error: unknown) => {
      message.textContent = errorText(error);
      message.hidden = false;
    });
  };
  const change = button('Change folder…', () => send('choose-folder'), {
    id: 'browser-downloads-folder',
  });
  const reset = button('Use the Downloads folder', () =>
    send('default-folder'),
  );
  root.append(
    el('h3', { className: 'settings-subhead', textContent: 'Downloads' }),
    folder,
    note,
    el('div', { className: 'settings-actions' }, change, reset),
    message,
  );

  function render(): void {
    if (!state) return;
    folder.textContent = state.folder;
    folder.title = state.folder;
    note.textContent = state.defaultFolder
      ? 'Files you download in the browser go to your Downloads folder.'
      : 'Files you download in the browser go to this folder.';
    // Moving focus off a button that hides would drop it to the page.
    if (state.defaultFolder && document.activeElement === reset) change.focus();
    reset.hidden = state.defaultFolder;
  }

  const take = (next: DownloadsState) => {
    state = newerState(state, next);
    render();
  };
  api.onDownloads(take);
  return {
    show: () =>
      void api.getDownloads().then(take, (error: unknown) => {
        message.textContent = errorText(error);
        message.hidden = false;
      }),
  };
}
