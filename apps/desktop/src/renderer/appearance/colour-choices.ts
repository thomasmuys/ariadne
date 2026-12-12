import {
  type Accent,
  ACCENT_IDS,
  type Appearance,
  type Contrast,
  CONTRAST_IDS,
  readAppearance,
  themeInputOf,
} from '../../appearance.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { themeColours } from '../../theme-palette.ts';
import type { Command, CommandRegistry } from '../commands/registry.ts';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { ThemeColours } from './theme-colours.ts';

type AppearanceApi = Pick<AriadneBridge, 'getAppearance' | 'setAppearance'>;

export const ACCENT_LABELS: Record<Accent, string> = {
  monochrome: 'Monochrome',
  indigo: 'Indigo',
  blue: 'Blue',
  violet: 'Violet',
  orange: 'Orange',
  rose: 'Rose',
};

export const CONTRAST_LABELS: Record<Contrast, string> = {
  standard: 'Standard',
  high: 'High',
};

interface ChoiceRow<T extends string> {
  row: HTMLElement;
  /** Marks `value` as the one chosen. */
  mark(value: T): void;
}

/**
 * One row of choices: a label, then the options as a segmented control
 * (docs/design.md). `pick` hears the option pressed.
 */
function choiceRow<T extends string>(options: {
  id: string;
  label: string;
  values: readonly T[];
  labels: Record<T, string>;
  pick: (value: T) => void;
  /** Draws more before an option's words, such as a colour swatch. */
  decorate?: (value: T) => Node;
}): ChoiceRow<T> {
  const { id, label, values, labels, pick, decorate } = options;
  const title = el('span', {
    id: `${id}-label`,
    className: 'appearance-label',
    textContent: label,
  });
  const group = el('div', { className: 'segmented' });
  group.setAttribute('role', 'group');
  group.setAttribute('aria-labelledby', title.id);
  const buttons = values.map((value) => {
    const button = el('button', { type: 'button' });
    button.dataset.value = value;
    if (decorate) {
      button.classList.add('with-swatch');
      button.append(decorate(value));
    }
    button.append(labels[value]);
    button.addEventListener('click', () => pick(value));
    return button;
  });
  group.append(...buttons);
  return {
    row: el('div', { id, className: 'appearance-setting' }, title, group),
    mark(value) {
      for (const button of buttons)
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.value === value),
        );
    },
  };
}

/**
 * Colours each dot in its accent, as the generator makes it in each scheme;
 * CSS picks the one in force. Worked out when first shown, not at start.
 */
function fillSwatches(dots: ReadonlyMap<Accent, HTMLElement>): void {
  for (const [accent, dot] of dots) {
    const input = themeInputOf({ accent, contrast: 'standard' });
    for (const scheme of ['light', 'dark'] as const) {
      const colour = themeColours(input, scheme).accent;
      if (colour) dot.style.setProperty(`--swatch-${scheme}`, colour);
    }
  }
}

/** Ctrl+K commands: each other accent, and high contrast on or off. */
function colourCommands(
  current: () => Appearance,
  choose: (change: Partial<Appearance>) => void,
): () => Command[] {
  return () => {
    const now = current();
    const accents = ACCENT_IDS.filter((id) => id !== now.accent).map(
      (id): Command => ({
        id: `appearance.accent.${id}`,
        title: `Switch accent to ${ACCENT_LABELS[id]}`,
        keywords: ['appearance', 'colour', 'color', 'theme'],
        run: () => choose({ accent: id }),
      }),
    );
    const high = now.contrast === 'high';
    return [
      ...accents,
      {
        id: 'appearance.contrast',
        title: high ? 'Turn off high contrast' : 'Turn on high contrast',
        keywords: ['appearance', 'contrast', 'accessibility', 'readable'],
        run: () => choose({ contrast: high ? 'standard' : 'high' }),
      },
    ];
  };
}

/**
 * Settings › Appearance: the accent and the contrast. A choice repaints the
 * window at once, which is its preview, and main sends it to every other
 * window and keeps it. Palette commands switch to each accent and turn high
 * contrast on or off.
 */
export function createColourChoices(
  root: HTMLElement,
  options: {
    api: AppearanceApi;
    colours: ThemeColours;
    commands: CommandRegistry;
  },
): { show(): void } {
  const { api, colours, commands } = options;
  const dots = new Map<Accent, HTMLElement>();
  const accent = choiceRow({
    id: 'accent-setting',
    label: 'Accent',
    values: ACCENT_IDS,
    labels: ACCENT_LABELS,
    pick: (id) => choose({ accent: id }),
    decorate: (id) => {
      const dot = el('span', { className: 'accent-swatch' });
      dot.setAttribute('aria-hidden', 'true');
      dots.set(id, dot);
      return dot;
    },
  });
  const contrast = choiceRow({
    id: 'contrast-setting',
    label: 'Contrast',
    values: CONTRAST_IDS,
    labels: CONTRAST_LABELS,
    pick: (level) => choose({ contrast: level }),
  });
  const hint = el('p', {
    className: 'appearance-hint',
    textContent:
      'The accent marks links, focus and the main button. High contrast makes text and lines stand out more.',
  });
  root.append(accent.row, contrast.row, hint);

  /** Answers to older requests must not undo a newer choice. */
  const answers = latestAnswer();

  const show = (appearance: Appearance) => {
    accent.mark(appearance.accent);
    contrast.mark(appearance.contrast);
  };

  function choose(change: Partial<Appearance>): void {
    const next = { ...colours.current(), ...change };
    colours.paint(next);
    const sent = answers.ask();
    api.setAppearance(next).catch(() => {
      if (sent.stale()) return;
      // The choice was refused: show what is really in force.
      void api
        .getAppearance()
        .then((current) => {
          if (!sent.stale()) colours.settle(readAppearance(current));
        })
        .catch(() => undefined);
    });
  }

  show(colours.current());
  // Marking a button pressed keeps it in place, focus included, so a change
  // from another window can show at once without moving the user.
  colours.onChange((appearance) => {
    answers.drop();
    show(appearance);
  });
  commands.addSource(colourCommands(colours.current, choose));

  let filled = false;
  return {
    show() {
      if (filled) return;
      filled = true;
      fillSwatches(dots);
    },
  };
}
