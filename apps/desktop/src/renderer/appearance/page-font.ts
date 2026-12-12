import {
  type Appearance,
  isFamilyName,
  PAGE_FONT_IDS,
  type PageFont,
} from '../../appearance.ts';
import type { Command } from '../commands/registry.ts';
import { el } from '../dom.ts';
import { createPicker } from '../picker/picker.ts';
import type { PickerChoice } from '../picker/choices.ts';
import { choiceRow } from './choice-row.ts';

const PAGE_FONT_LABELS: Record<PageFont, string> = {
  sans: 'Sans',
  serif: 'Serif',
  mono: 'Mono',
  installed: 'Installed',
};

/** At most this many installed families are offered. */
const MAX_FAMILIES = 2000;

/** The families of the fonts on this computer, as Chromium lists them. */
export type ListFonts = () => Promise<readonly string[]>;

interface LocalFont {
  readonly family: string;
}

/**
 * Chromium's Local Font Access: every font installed on the computer. Main
 * grants the permission to the app's own windows only (web-session.ts).
 */
const listLocalFonts: ListFonts = async () => {
  const query = (
    window as Window & { queryLocalFonts?: () => Promise<LocalFont[]> }
  ).queryLocalFonts;
  if (!query) throw new Error('This window cannot list fonts');
  return familiesOf(await query.call(window));
};

/**
 * One entry per family, in alphabetical order, keeping only names the app
 * can put in CSS (`isFamilyName`), and at most `MAX_FAMILIES`.
 */
export function familiesOf(fonts: readonly LocalFont[]): string[] {
  const families = new Set<string>();
  for (const { family } of fonts) {
    if (families.size >= MAX_FAMILIES) break;
    if (isFamilyName(family)) families.add(family);
  }
  return [...families].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );
}

function fontChoices(installed: readonly string[] | undefined, value: string) {
  const families = installed ?? [];
  const choices: PickerChoice[] = families.map((name) => ({
    value: name,
    text: name,
  }));
  // A font chosen on another computer may be missing here; keep it shown.
  if (value && !families.includes(value))
    choices.unshift({
      value,
      text: installed ? `${value} (not installed)` : value,
    });
  return choices;
}

/**
 * Settings › Appearance › Page font: Sans (Inter, the default), Serif, Mono,
 * or Installed with a picker of the fonts on this computer. The list is read
 * the first time the picker is pressed (Chromium lets a page read fonts only
 * in answer to the user) and kept for the window's life.
 */
export function createPageFontChoice(options: {
  current: () => Appearance;
  choose: (change: Partial<Appearance>) => void;
  listFonts?: ListFonts | undefined;
}): {
  row: HTMLElement;
  show(appearance: Appearance): void;
  commands(): Command[];
} {
  const { current, choose, listFonts = listLocalFonts } = options;
  /** The installed family last chosen here, to go back to from Sans. */
  let remembered = current().pageFamily;
  let installed: readonly string[] | undefined;
  let loading: Promise<void> | undefined;

  const buttons = choiceRow({
    id: 'page-font-setting',
    label: 'Page font',
    values: PAGE_FONT_IDS,
    labels: PAGE_FONT_LABELS,
    pick: (font) => {
      if (font !== 'installed') return choose({ pageFont: font });
      family.hidden = false;
      if (remembered) {
        choose({ pageFont: 'installed', pageFamily: remembered });
        return;
      }
      // Nothing to show yet: open the list of fonts to pick one from.
      picker.focus();
      picker.click();
    },
  });

  const picker = createPicker({
    className: 'field',
    label: 'Installed font',
    placeholder: 'Choose a font',
  });
  picker.id = 'page-family';
  const note = el('span', { className: 'appearance-note' });
  note.setAttribute('role', 'status');
  const family = el(
    'div',
    { id: 'page-family-setting', className: 'appearance-setting' },
    el('label', {
      className: 'appearance-label',
      htmlFor: picker.id,
      textContent: 'Font',
    }),
    picker,
    note,
  );

  const setChoices = () => {
    const value = current().pageFamily || remembered;
    picker.setChoices(fontChoices(installed, value));
    picker.value = value;
  };

  const load = () => {
    if (loading) return;
    note.textContent = 'Reading fonts…';
    loading = listFonts()
      .then((families) => {
        note.textContent = families.length ? '' : 'No fonts found.';
        installed = families;
        setChoices();
      })
      .catch(() => {
        // Let a later press try again.
        loading = undefined;
        note.textContent =
          "Couldn't read this computer's fonts. Open the list to try again.";
      });
  };
  // Before the press opens the menu, so the list can fill it.
  picker.addEventListener('pointerdown', load);
  picker.addEventListener('click', load);
  picker.addEventListener('keydown', (event) => {
    if (
      ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
    )
      load();
  });
  // Closed without a font picked while another font is in force: the row
  // goes away again.
  picker.addEventListener('close', () => {
    if (current().pageFont !== 'installed') family.hidden = true;
  });
  picker.addEventListener('change', () => {
    if (!picker.value) return;
    remembered = picker.value;
    choose({ pageFont: 'installed', pageFamily: picker.value });
  });

  const show = (appearance: Appearance) => {
    buttons.mark(appearance.pageFont);
    if (appearance.pageFont !== 'installed') {
      // Leaves the picker open while the user is in it.
      if (!family.contains(document.activeElement)) family.hidden = true;
      return;
    }
    remembered = appearance.pageFamily;
    family.hidden = false;
    if (!picker.choices.some((choice) => choice.value === remembered))
      setChoices();
    picker.value = remembered;
  };

  const commands = (): Command[] => {
    const now = current().pageFont;
    const presets: PageFont[] = ['sans', 'serif', 'mono'];
    return presets
      .filter((font) => font !== now)
      .map((font) => ({
        id: `appearance.page-font.${font}`,
        title: `Write pages in ${PAGE_FONT_LABELS[font]}`,
        keywords: ['appearance', 'font', 'typeface', 'page', 'writing'],
        run: () => choose({ pageFont: font }),
      }));
  };

  return {
    row: el('div', { className: 'page-font' }, buttons.row, family),
    show,
    commands,
  };
}
