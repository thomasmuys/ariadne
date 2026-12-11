import { MAX_BOOKMARKS } from '@ariadne/contracts';
import type {
  BOOKMARK_FILE,
  BookmarkImportResult,
} from '../../browser-tabs/bookmark-import-channels.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPicker } from '../picker/picker.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { latestAnswer } from '../latest-answer.ts';

/** Main's word for a file the user picks; the renderer takes only types from main. */
const FROM_FILE: typeof BOOKMARK_FILE = 'file';

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** What an import did, in words. */
export function importSummary(result: BookmarkImportResult): string {
  if (result.found === 0) return 'No bookmarks were found there.';
  const said: string[] = [];
  if (result.added > 0) {
    said.push(`Added ${count(result.added, 'bookmark', 'bookmarks')}.`);
  } else if (result.existing === result.found) {
    said.push(
      result.found === 1
        ? 'That bookmark is already in your bookmarks.'
        : `All ${count(result.found, 'bookmark', 'bookmarks')} are already in your bookmarks.`,
    );
  } else {
    said.push('No bookmarks were added.');
  }
  if (result.existing > 0 && result.existing < result.found) {
    said.push(
      `${count(result.existing, 'was', 'were')} already in your bookmarks.`,
    );
  }
  if (result.overLimit > 0) {
    said.push(
      `${count(result.overLimit, 'was', 'were')} left out: Ariadne keeps at most ${MAX_BOOKMARKS.toLocaleString('en')} bookmarks.`,
    );
  }
  return said.join(' ');
}

/**
 * Settings > Browser's bookmark import: a choice of the Chrome and Edge
 * profiles on this computer with Import, and Import from a file… for a
 * bookmarks HTML file. Looks for the browsers each time the section shows.
 * While an import runs its button says so and further presses wait.
 */
export function mountBookmarkImportSetting(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'bookmarkSources' | 'importBookmarks'>,
): SettingsPart {
  const picker = createPicker({ className: 'field' });
  picker.id = 'browser-bookmark-source';
  const importBrowser = button('Import', () =>
    start(picker.value, importBrowser),
  );
  const importFile = button('Import from a file…', () =>
    start(FROM_FILE, importFile),
  );
  const field = el(
    'div',
    { className: 'settings-field', hidden: true },
    el('label', { htmlFor: picker.id, textContent: 'Import from' }),
    picker,
    importBrowser,
  );
  const none = el('p', {
    className: 'settings-intro',
    hidden: true,
    textContent:
      'Chrome and Edge aren’t on this computer, or have no bookmarks yet.',
  });
  const status = el('p', { className: 'settings-status' });
  status.setAttribute('role', 'status');
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    el('h3', {
      className: 'settings-subhead',
      id: 'browser-bookmark-import',
      textContent: 'Import bookmarks',
    }),
    el('p', {
      className: 'settings-intro',
      textContent:
        'Bring in your bookmarks from Chrome or Edge on this computer, or from a bookmarks file another browser exported. Folders aren’t kept, and a site you’ve bookmarked already isn’t added again.',
    }),
    field,
    none,
    el('div', { className: 'settings-actions' }, importFile),
    status,
    message,
  );

  /** The import running, if any: one at a time. */
  let running = false;
  function start(source: string, pressed: HTMLButtonElement): void {
    if (running || !source) return;
    running = true;
    const label = pressed.textContent;
    pressed.textContent = 'Importing…';
    // The other button waits too; say so rather than ignore it silently.
    const other = pressed === importFile ? importBrowser : importFile;
    other.setAttribute('aria-disabled', 'true');
    status.textContent = '';
    message.hidden = true;
    api
      .importBookmarks(source)
      .then(
        (result) => {
          if (result) status.textContent = importSummary(result);
        },
        (error: unknown) => {
          message.textContent = errorText(error);
          message.hidden = false;
        },
      )
      .finally(() => {
        running = false;
        pressed.textContent = label;
        other.removeAttribute('aria-disabled');
      });
  }

  /** Only the newest look for sources is shown. */
  const looks = latestAnswer();
  function load(): void {
    const asked = looks.ask();
    api.bookmarkSources().then(
      (sources) => {
        if (asked.stale()) return;
        if (!running) message.hidden = true;
        const kept = picker.value;
        picker.setChoices(
          sources.map(({ id, label }) => ({ value: id, text: label })),
        );
        picker.value = sources.some(({ id }) => id === kept)
          ? kept
          : (sources[0]?.id ?? '');
        // Moving focus off a part that hides would drop it to the page.
        if (sources.length === 0 && field.contains(document.activeElement)) {
          importFile.focus();
        }
        field.hidden = sources.length === 0;
        none.hidden = sources.length > 0;
      },
      (error: unknown) => {
        if (asked.stale()) return;
        message.textContent = errorText(error);
        message.hidden = false;
      },
    );
  }

  return { show: load };
}
