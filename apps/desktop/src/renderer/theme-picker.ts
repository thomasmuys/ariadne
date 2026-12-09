import type { AriadneBridge } from '../ipc.ts';
import { THEME_SOURCES, type ThemeSource } from '../theme.ts';

type ThemeApi = Pick<AriadneBridge, 'getTheme' | 'onTheme' | 'setTheme'>;

const LABELS: Record<ThemeSource, string> = {
  system: 'Follow system',
  light: 'Light',
  dark: 'Dark',
};

/**
 * The theme setting in the sidebar: Follow system, Light or Dark. The main
 * process applies and keeps the choice; the window's CSS follows on its own.
 */
export function createThemePicker(root: HTMLElement, api: ThemeApi): void {
  const label = document.createElement('label');
  label.textContent = 'Theme';
  const select = document.createElement('select');
  select.id = 'theme-select';
  label.htmlFor = select.id;
  for (const source of THEME_SOURCES) {
    const option = document.createElement('option');
    option.value = source;
    option.textContent = LABELS[source];
    select.append(option);
  }
  select.value = 'system';
  root.replaceChildren(label, select);

  /** Answers to older requests must not undo a newer choice. */
  let sequence = 0;

  /** A choice from elsewhere that arrived while the menu had focus. */
  let held: ThemeSource | undefined;

  const show = (theme: ThemeSource) => {
    // Don't change the menu under a user who is choosing in it. A window in
    // the background keeps its focused element, so check the window too.
    if (document.hasFocus() && document.activeElement === select) held = theme;
    else select.value = theme;
  };

  select.addEventListener('blur', () => {
    if (held !== undefined) select.value = held;
    held = undefined;
  });

  select.addEventListener('change', () => {
    const theme = select.value as ThemeSource;
    held = undefined;
    sequence += 1;
    const sent = sequence;
    api.setTheme(theme).catch(() => {
      if (sent !== sequence) return;
      // Ask again so the menu shows what is really in force.
      void api
        .getTheme()
        .then((current) => {
          if (sent === sequence) select.value = current;
        })
        .catch(() => undefined);
    });
  });

  api.onTheme((theme) => {
    sequence += 1;
    show(theme);
  });

  const asked = ++sequence;
  void api
    .getTheme()
    .then((theme) => {
      if (asked === sequence) show(theme);
    })
    .catch(() => undefined);
}
