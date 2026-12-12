import {
  chosen,
  hasChoices,
  isEmptyValue,
  isLinkType,
  formatNumber,
  localDay,
  progressFill,
  ROW_AUTHOR_NAMES,
  rowIdText,
  type DateValue,
  type Property,
  type PropertyValue,
  type RowAuthor,
} from '@ariadne/contracts';
import { asRead } from '@ariadne/database';
import { shortDay } from '../date-picker/short-day.ts';
import { el } from '../dom.ts';
import { icon } from '../icons.ts';
import { prependIcon } from '../page-icons/icon-label.ts';
import { linkChips, personWords, type LinkChip } from './link-names.ts';

/*
 * How a property's value shows in its cell (#933): pills for options, a bar
 * for progress, days in the locale's words. Every pill keeps a slot for an
 * icon in front (#883); a status fills it with its group's dot.
 */

const STAMP = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** One end of a date: "14 Dec", "14 Dec 2027", with ", 14:30" for a time. */
function dateEnd(at: string, today: string): string {
  const [day = '', time] = at.split('T');
  const words = shortDay(day, today);
  return time ? `${words}, ${time}` : words;
}

/** A date value as the cell shows it: "14 Dec → 16 Dec". */
function dateWords(value: DateValue, today = localDay()): string {
  const start = dateEnd(value.start, today);
  return value.end === undefined
    ? start
    : `${start} → ${dateEnd(value.end, today)}`;
}

/** A pill for an option, with its icon slot and colour. */
export function choicePill(
  name: string,
  color: string | undefined,
  group?: string,
): HTMLElement {
  const slot = el('span', { className: 'property-pill-icon' });
  slot.setAttribute('aria-hidden', 'true');
  if (group) slot.dataset.group = group;
  const pill = el(
    'span',
    { className: 'property-pill' },
    slot,
    el('span', { className: 'property-pill-text', textContent: name }),
  );
  pill.dataset.color = color ?? 'gray';
  return pill;
}

function progressBar(value: number, text: string): HTMLElement {
  const bar = el('span', { className: 'property-progress' });
  bar.style.setProperty('--fill', `${progressFill(value)}%`);
  bar.setAttribute('aria-hidden', 'true');
  return el('span', { className: 'property-progress-cell' }, bar, text);
}

function tickBox(ticked: boolean): HTMLElement {
  const box = el('span', { className: 'property-tick' });
  box.dataset.ticked = String(ticked);
  box.setAttribute('aria-hidden', 'true');
  if (ticked) box.append(icon('check'));
  return box;
}

export interface Cell {
  /** What the cell draws. */
  nodes: (Node | string)[];
  /** The value in words, for its accessible name. */
  words: string;
}

const text = (words: string): Cell => ({ nodes: [words], words });

/** A chip for something a relation links: clicking it opens that. */
function linkChip(chip: LinkChip): HTMLElement {
  const pill = el(
    'span',
    { className: 'property-pill property-chip' },
    el('span', { className: 'property-pill-text', textContent: chip.title }),
  );
  prependIcon(pill, chip.icon ?? '');
  pill.dataset.openKind = chip.kind;
  pill.dataset.openId = chip.id;
  pill.title = `Open ${chip.title}`;
  return pill;
}

/** A relation's linked titles, or a person property's people, as chips. */
function linksCell(property: Property, value: readonly string[]): Cell {
  if (property.type === 'person') {
    const names = value.map(personWords);
    return {
      nodes: names.map((name) => choicePill(name, 'gray')),
      words: names.join(', '),
    };
  }
  const chips = linkChips(property, value);
  if (chips.length === 0) return text('Empty');
  return {
    nodes: chips.map(linkChip),
    words: chips.map((chip) => chip.title).join(', '),
  };
}

const choiceCell = (property: Property, value: PropertyValue): Cell => {
  const picked = chosen(property.options, value);
  return {
    nodes: picked.map((c) => choicePill(c.name, c.color, c.group)),
    words: picked.map((c) => c.name).join(', ') || 'Empty',
  };
};

const numberCell = ({ type, options }: Property, value: number): Cell => {
  if (type === 'id') return text(rowIdText(options, value));
  const words = formatNumber(value, options);
  return options.numberFormat === 'progress'
    ? { nodes: [progressBar(value, words)], words }
    : text(words);
};

const urlCell = (value: string): Cell => ({
  nodes: [
    el('span', {
      className: 'property-link',
      textContent: value.replace(/^https?:\/\//i, ''),
    }),
  ],
  words: value,
});

/** Cells for values stored as text, by type: Ariadne's own, links, the rest. */
function textCell(type: Property['type'], value: string): Cell {
  switch (type) {
    case 'createdTime':
    case 'editedTime':
      return text(STAMP.format(new Date(value)));
    case 'createdBy':
    case 'editedBy':
      return text(ROW_AUTHOR_NAMES[value as RowAuthor]);
    case 'url':
      return urlCell(value);
    default:
      return text(value);
  }
}

/** The nodes and words for `value` of `property`; "Empty" for none. */
export function cellOf(
  property: Property,
  value: PropertyValue | undefined,
): Cell {
  // A rollup or formula shows as what it comes to: a sum of prices in
  // euros (#1140), a tick (#913).
  if (property.type === 'rollup' || property.type === 'formula') {
    return cellOf({ ...property, ...asRead(property) }, value);
  }
  if (property.type === 'checkbox') {
    const ticked = value === true;
    return {
      nodes: [tickBox(ticked)],
      words: ticked ? 'Ticked' : 'Not ticked',
    };
  }
  if (value === undefined || isEmptyValue(value)) return text('Empty');
  if (hasChoices(property.type)) return choiceCell(property, value);
  if (isLinkType(property.type) && Array.isArray(value)) {
    return linksCell(property, value);
  }
  if (typeof value === 'number') return numberCell(property, value);
  if (typeof value === 'string') return textCell(property.type, value);
  if (typeof value === 'object' && !Array.isArray(value)) {
    return text(dateWords(value));
  }
  return text(String(value));
}
