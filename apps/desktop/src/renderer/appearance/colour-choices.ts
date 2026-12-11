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

const ACCENT_LABELS: Record<Accent, string> = {
  monochrome: 'Monochrome',
  indigo: 'Indigo',
  blue: 'Blue',
  violet: 'Violet',
  orange: 'Orange',
  rose: 'Rose',
};

const CONTRAST_LABELS: Record<Contrast, string> = {
  standard: 'Standard',
  high: 'High',
};

/** One row of choices: a label, then the options as radio buttons. */
function choiceRow<T extends string>(options: {
  id: string;
  label: string;
  values: readonly T[];
  labels: Record<T, string>;
  /** Draws more before an option's words, such as a colour swatch. */
  decorate?: (value: T) => Node | undefined;
}): { row: HTMLElement; group: HTMLElement; radios: HTMLInputElement[] } {
  const { id, label, values, labels, decorate } = options;
  const title = el('span', {
    id: `${id}-label`,
    className: 'appearance-label',
    textContent: label,
  });
  const group = el('div', { className: 'appearance-choices' });
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', title.id);
  const radios = values.map((value) => {
    const radio = el('input', { type: 'radio', name: id, value });
    const mark = decorate?.(value);
    group.append(
      el(
        'label',
        { className: 'appearance-choice' },
        radio,
        ...(mark ? [mark] : []),
        el('span', { textContent: labels[value] }),
      ),
    );
    return radio;
  });
  const row = el('div', { id, className: 'appearance-setting' }, title, group);
  return { row, group, radios };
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
  });
  const hint = el('p', {
    className: 'appearance-hint',
    textContent:
      'The accent marks links, focus and the main button. High contrast makes text and lines stand out more.',
  });
  root.append(accent.row, contrast.row, hint);

  /** Answers to older requests must not undo a newer choice. */
  const answers = latestAnswer();
  /** An appearance from elsewhere that arrived while a choice had focus. */
  let held: Appearance | undefined;

  const check = (appearance: Appearance) => {
    for (const radio of accent.radios)
      radio.checked = radio.value === appearance.accent;
    for (const radio of contrast.radios)
      radio.checked = radio.value === appearance.contrast;
  };
  const choosing = () =>
    document.hasFocus() && root.contains(document.activeElement);
  const show = (appearance: Appearance) => {
    // Don't move the choice under a user who is picking in it.
    if (choosing()) held = appearance;
    else check(appearance);
  };
  root.addEventListener('focusout', (event) => {
    if (held === undefined) return;
    if (
      event.relatedTarget instanceof Node &&
      root.contains(event.relatedTarget)
    )
      return;
    check(held);
    held = undefined;
  });

  function choose(change: Partial<Appearance>): void {
    const next = { ...colours.current(), ...change };
    held = undefined;
    check(next);
    colours.paint(next);
    const sent = answers.ask();
    api.setAppearance(next).catch(() => {
      if (sent.stale()) return;
      // Paint what is really in force.
      void api
        .getAppearance()
        .then((current) => {
          if (sent.stale()) return;
          // The user's own choice was refused: show what is in force now.
          held = undefined;
          colours.settle(readAppearance(current));
          check(colours.current());
        })
        .catch(() => undefined);
    });
  }

  for (const radio of accent.radios) {
    radio.addEventListener('change', () => {
      if (radio.checked) choose({ accent: radio.value as Accent });
    });
  }
  for (const radio of contrast.radios) {
    radio.addEventListener('change', () => {
      if (radio.checked) choose({ contrast: radio.value as Contrast });
    });
  }

  check(colours.current());
  colours.onChange((appearance) => {
    answers.drop();
    show(appearance);
  });

  commands.addSource(() => {
    const now = colours.current();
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
  });

  let filled = false;
  return {
    show() {
      if (filled) return;
      filled = true;
      fillSwatches(dots);
    },
  };
}
