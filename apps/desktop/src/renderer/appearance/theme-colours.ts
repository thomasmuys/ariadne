import {
  type Appearance,
  DEFAULT_APPEARANCE,
  hasDefaultColours,
  isFamilyName,
  readAppearance,
  sameAppearance,
  themeInputOf,
} from '../../appearance.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { themeCss } from '../../theme-palette.ts';
import { latestAnswer } from '../latest-answer.ts';

type AppearanceApi = Pick<AriadneBridge, 'getAppearance' | 'onAppearance'>;

/** Where a window keeps the last appearance, to paint it before main answers. */
const CACHE_KEY = 'ariadne.appearance';

export interface ThemeColours {
  /** The appearance painted now. */
  current(): Appearance;
  /**
   * Paints an appearance at once, before main confirms it (a preview). Until
   * main sends it back, older appearances main sends are passed over.
   */
  paint(appearance: Appearance): void;
  /** Paints what main says is in force, ending any preview (a refused save). */
  settle(appearance: Appearance): void;
  /** Hears each appearance painted, from this window or another. */
  onChange(listener: (appearance: Appearance) => void): () => void;
}

/**
 * Paints the chosen accent and contrast over theme.css's default colours, in
 * a constructed sheet (the window's policy refuses inline styles), sets the
 * page font as `data-page-font` on the root (theme.css picks the family; the
 * sheet names an installed one), and keeps both in step with main. The
 * last choice is kept in `localStorage`, so a window opens in it without a
 * flash of the default; the default itself needs no sheet, since theme.css
 * already has it.
 */
export function followThemeColours(
  api: AppearanceApi,
  doc: Document = document,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): ThemeColours {
  const sheet = new CSSStyleSheet();
  const listeners = new Set<(appearance: Appearance) => void>();
  let painted: Appearance = DEFAULT_APPEARANCE;
  /** The latest preview main has not sent back yet. */
  let pending: Appearance | undefined;

  const paint = (appearance: Appearance) => {
    const same = sameAppearance(appearance, painted);
    painted = appearance;
    doc.documentElement.dataset.textSize = appearance.textSize ?? 'standard';
    doc.documentElement.dataset.pageFont = appearance.pageFont;
    const others = doc.adoptedStyleSheets.filter((each) => each !== sheet);
    const css = appearanceCss(appearance);
    if (!css) {
      doc.adoptedStyleSheets = others;
    } else {
      if (!same || !doc.adoptedStyleSheets.includes(sheet))
        sheet.replaceSync(css);
      doc.adoptedStyleSheets = [...others, sheet];
    }
    try {
      storage.setItem(CACHE_KEY, JSON.stringify(appearance));
    } catch {
      // Storage full or off: the window only opens in the default first.
    }
    for (const listener of listeners) listener(appearance);
  };

  paint(readAppearance(cached(storage)));

  /** Main's answer to an older ask must not undo a newer appearance. */
  const answers = latestAnswer();
  api.onAppearance((sent) => {
    const appearance = readAppearance(sent);
    // Main sends each choice back in order: one before the latest preview
    // would briefly paint older colours over it.
    if (pending) {
      if (!sameAppearance(appearance, pending)) return;
      pending = undefined;
    }
    answers.drop();
    paint(appearance);
  });
  const asked = answers.ask();
  void api
    .getAppearance()
    .then((appearance) => {
      if (!asked.stale()) paint(readAppearance(appearance));
    })
    .catch(() => undefined);

  return {
    current: () => painted,
    paint: (appearance) => {
      // A preview wins over an answer still on its way.
      answers.drop();
      pending = appearance;
      paint(appearance);
    },
    settle: (appearance) => {
      answers.drop();
      pending = undefined;
      paint(appearance);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The sheet an appearance needs over theme.css: generated colours unless
 * they are the default, and an installed page font's family, with Inter
 * behind it for any letter the font lacks. Empty when theme.css has it all.
 */
function appearanceCss(appearance: Appearance): string {
  const parts: string[] = [];
  if (!hasDefaultColours(appearance))
    parts.push(themeCss(themeInputOf(appearance)));
  // isFamilyName allows no quote or backslash, so the name can't end the string.
  if (
    appearance.pageFont === 'installed' &&
    isFamilyName(appearance.pageFamily)
  )
    parts.push(
      `:root[data-page-font='installed'] { --font-writing: "${appearance.pageFamily}", var(--font-ui); }`,
    );
  return parts.join('\n');
}

function cached(storage: Pick<Storage, 'getItem'>): unknown {
  try {
    const text = storage.getItem(CACHE_KEY);
    return text === null || text.length > 400 ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}
