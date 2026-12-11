import type { Appearance } from '../../appearance.ts';
import type { AriadneBridge } from '../../ipc.ts';
import type { ThemeSource } from '../../theme.ts';
import {
  ACCENT_LABELS,
  CONTRAST_LABELS,
} from '../appearance/colour-choices.ts';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';

export type GalleryThemeApi = Pick<
  AriadneBridge,
  'getTheme' | 'onTheme' | 'getAppearance' | 'onAppearance'
>;

const THEME_WORDS: Record<ThemeSource, string> = {
  system: 'Theme follows the system',
  light: 'Light theme',
  dark: 'Dark theme',
};

/** What the line says: the theme, accent and contrast in force. */
export function themeWords(theme: ThemeSource, appearance: Appearance): string {
  return `${THEME_WORDS[theme]} · ${ACCENT_LABELS[appearance.accent]} accent · ${CONTRAST_LABELS[appearance.contrast]} contrast`;
}

export interface ThemeLine {
  readonly element: HTMLElement;
  /** Starts following the theme and colours; the view shows. */
  follow(): void;
  /** Stops following them and drops answers on their way; the view hides. */
  stop(): void;
}

/**
 * A line saying which theme, accent and contrast the gallery shows, kept
 * current while it shows, so a screenshot says what it was taken with.
 */
export function createThemeLine(api: GalleryThemeApi): ThemeLine {
  const element = el('p', { className: 'gallery-theme' });
  element.setAttribute('role', 'status');
  let theme: ThemeSource | undefined;
  let appearance: Appearance | undefined;
  let following = false;
  const themes = latestAnswer(() => following);
  const appearances = latestAnswer(() => following);
  let unsubscribe: (() => void)[] = [];

  const draw = () => {
    if (theme && appearance)
      element.textContent = themeWords(theme, appearance);
  };

  async function load(): Promise<void> {
    const askedTheme = themes.ask();
    const askedAppearance = appearances.ask();
    const [nowTheme, nowAppearance] = await Promise.all([
      api.getTheme(),
      api.getAppearance(),
    ]);
    if (!askedTheme.stale()) theme = nowTheme;
    if (!askedAppearance.stale()) appearance = nowAppearance;
    draw();
  }

  return {
    element,
    follow() {
      if (following) return;
      following = true;
      unsubscribe = [
        api.onTheme((next) => {
          themes.drop();
          theme = next;
          draw();
        }),
        api.onAppearance((next) => {
          appearances.drop();
          appearance = next;
          draw();
        }),
      ];
      // A window without the bridge's answer keeps the line empty.
      load().catch(() => undefined);
    },
    stop() {
      following = false;
      themes.drop();
      appearances.drop();
      for (const off of unsubscribe) off();
      unsubscribe = [];
    },
  };
}
