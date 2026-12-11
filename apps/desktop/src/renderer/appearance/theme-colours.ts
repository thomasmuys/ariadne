import {
  type Appearance,
  DEFAULT_APPEARANCE,
  isDefaultAppearance,
  readAppearance,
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
  /** Paints an appearance at once, before main confirms it (a preview). */
  paint(appearance: Appearance): void;
  /** Hears each appearance painted, from this window or another. */
  onChange(listener: (appearance: Appearance) => void): () => void;
}

/**
 * Paints the chosen accent and contrast over theme.css's default colours, in
 * a constructed sheet (the window's policy refuses inline styles), and keeps
 * them in step with main. The last choice is kept in `localStorage`, so a
 * window opens in it without a flash of the default; the default itself
 * needs no sheet, since theme.css already has it.
 */
export function followThemeColours(
  api: AppearanceApi,
  doc: Document = document,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): ThemeColours {
  const sheet = new CSSStyleSheet();
  const listeners = new Set<(appearance: Appearance) => void>();
  let painted: Appearance = DEFAULT_APPEARANCE;

  const paint = (appearance: Appearance) => {
    const same =
      appearance.accent === painted.accent &&
      appearance.contrast === painted.contrast;
    painted = appearance;
    const others = doc.adoptedStyleSheets.filter((each) => each !== sheet);
    if (isDefaultAppearance(appearance)) {
      doc.adoptedStyleSheets = others;
    } else {
      if (!same || !doc.adoptedStyleSheets.includes(sheet))
        sheet.replaceSync(themeCss(themeInputOf(appearance)));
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
  api.onAppearance((appearance) => {
    answers.drop();
    paint(readAppearance(appearance));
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
      paint(appearance);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function cached(storage: Pick<Storage, 'getItem'>): unknown {
  try {
    const text = storage.getItem(CACHE_KEY);
    return text === null || text.length > 200 ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}
