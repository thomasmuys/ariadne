import type { AriadneBridge } from '../ipc.ts';
import { THEME_SOURCES, type ThemeSource } from '../theme.ts';
import type { Command, CommandRegistry } from './commands/registry.ts';
import { el } from './dom.ts';
import { labelled } from './picker/choices.ts';
import { createPicker } from './picker/picker.ts';
import type { SettingsSection } from './settings/settings-section.ts';
import { latestAnswer } from './latest-answer.ts';
import { createColourChoices } from './appearance/colour-choices.ts';
import { followThemeColours } from './appearance/theme-colours.ts';

type ThemeApi = Pick<AriadneBridge, 'getTheme' | 'onTheme' | 'setTheme'>;

const LABELS: Record<ThemeSource, string> = {
  system: 'Follow system',
  light: 'Light',
  dark: 'Dark',
};

/** The palette's words for switching to each theme. */
const COMMANDS: Record<ThemeSource, string> = {
  system: 'Switch theme to follow the system',
  light: 'Switch to light theme',
  dark: 'Switch to dark theme',
};

/**
 * The theme setting in the sidebar: Follow system, Light or Dark, and a
 * palette command for each theme not in force. The main process applies and
 * keeps the choice; the window's CSS follows on its own.
 */
export function createThemePicker(
  root: HTMLElement,
  api: ThemeApi,
  commands: CommandRegistry,
): void {
  const label = el('label', { textContent: 'Theme' });
  const select = createPicker({
    className: 'field',
    choices: labelled(THEME_SOURCES, LABELS),
    value: 'system',
  });
  select.id = 'theme-select';
  label.htmlFor = select.id;
  root.replaceChildren(label, select);

  /** Answers to older requests must not undo a newer choice. */
  const answers = latestAnswer();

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

  select.addEventListener('change', () => choose(select.value as ThemeSource));

  function choose(theme: ThemeSource): void {
    select.value = theme;
    held = undefined;
    const sent = answers.ask();
    api.setTheme(theme).catch(() => {
      if (sent.stale()) return;
      // Ask again so the menu shows what is really in force.
      void api
        .getTheme()
        .then((current) => {
          if (!sent.stale()) select.value = current;
        })
        .catch(() => undefined);
    });
  }

  commands.addSource(() =>
    THEME_SOURCES.filter((source) => source !== (held ?? select.value)).map(
      (source): Command => ({
        id: `theme.${source}`,
        title: COMMANDS[source],
        keywords: ['appearance', 'colour', 'color', 'mode', LABELS[source]],
        run: () => choose(source),
      }),
    ),
  );

  api.onTheme((theme) => {
    answers.drop();
    show(theme);
  });

  const asked = answers.ask();
  void api
    .getTheme()
    .then((theme) => {
      if (!asked.stale()) show(theme);
    })
    .catch(() => undefined);
}

/**
 * Settings > Appearance: the theme, the accent and the contrast. Mounted
 * once as the window starts, so it also starts painting the chosen accent
 * and contrast.
 */
export const appearanceSection: SettingsSection = {
  id: 'appearance',
  label: 'Appearance',
  group: 'General',
  keywords: ['theme', 'dark', 'light', 'accent', 'contrast'],
  settings: [
    {
      label: 'Theme',
      help: 'Follow system, Light or Dark.',
      keywords: ['colour', 'color', 'mode', 'dark mode'],
      anchor: 'theme-select',
    },
    {
      label: 'Accent',
      help: 'The colour of links, focus and the main button.',
      keywords: ['colour', 'color', 'highlight', 'indigo', 'blue', 'violet'],
      anchor: 'accent-setting',
    },
    {
      label: 'Contrast',
      help: 'Standard or High, for text and lines that stand out more.',
      keywords: ['high contrast', 'accessibility', 'readable', 'legible'],
      anchor: 'contrast-setting',
    },
  ],
  mount(root, { api, commands }) {
    const colours = followThemeColours(api);
    const theme = document.createElement('div');
    theme.id = 'theme';
    const choices = document.createElement('div');
    choices.className = 'appearance-colours';
    root.append(theme, choices);
    createThemePicker(theme, api, commands);
    return createColourChoices(choices, { api, colours, commands });
  },
};
