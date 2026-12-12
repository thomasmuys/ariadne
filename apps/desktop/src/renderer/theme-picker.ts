import type { AriadneBridge } from '../ipc.ts';
import { THEME_SOURCES, type ThemeSource } from '../theme.ts';
import type { Command, CommandRegistry } from './commands/registry.ts';
import { el } from './dom.ts';
import { holdWhileFocused } from './hold-while-focused.ts';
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

  /** Don't change the menu under a user who is choosing in it. */
  const hold = holdWhileFocused<ThemeSource>(select, (theme) => {
    select.value = theme;
  });
  const show = (theme: ThemeSource) => hold.show(theme);

  select.addEventListener('change', () => choose(select.value as ThemeSource));

  function choose(theme: ThemeSource): void {
    select.value = theme;
    hold.drop();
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
    THEME_SOURCES.filter(
      (source) => source !== (hold.held() ?? select.value),
    ).map((source): Command => ({
      id: `theme.${source}`,
      title: COMMANDS[source],
      keywords: ['appearance', 'colour', 'color', 'mode', LABELS[source]],
      run: () => choose(source),
    })),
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
 * Settings > Appearance: the theme, the accent, the contrast and the page
 * font. Mounted once as the window starts, so it also starts painting the
 * chosen accent, contrast and page font.
 */
export const appearanceSection: SettingsSection = {
  id: 'appearance',
  label: 'Appearance',
  group: 'General',
  keywords: ['theme', 'dark', 'light', 'accent', 'contrast', 'font'],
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
    {
      label: 'Text size',
      help: 'Small, Standard or Large for pages and task descriptions.',
      anchor: 'text-size-setting',
      keywords: ['font size', 'reading'],
    },
    {
      label: 'Page font',
      help: 'Sans, Serif, Mono or a font installed on this computer, for pages and task descriptions.',
      keywords: ['font', 'typeface', 'writing', 'Inter', 'Georgia', 'serif'],
      anchor: 'page-font-setting',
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
