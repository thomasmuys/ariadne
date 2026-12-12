import {
  contactRef,
  personParts,
  type Person,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import { el } from '../dom.ts';
import { icon } from '../icons.ts';
import { latestAnswer } from '../latest-answer.ts';
import { prependIcon } from '../page-icons/icon-label.ts';
import {
  linkCandidates,
  linkChips,
  personWords,
  type LinkChip,
} from './link-names.ts';

/*
 * The menu that picks what a relation links, or who a person property
 * names (#1139): a field that finds rows, tasks, pages or people by their
 * words, over a list box with those picked first. Enter links or unlinks
 * the one under the cursor and the menu stays open; Ctrl+Enter opens a
 * linked row, page or task.
 */

/** Most lines the menu lists besides those picked: the field finds the rest. */
const MAX_FOUND = 50;

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** One line of the menu. */
export interface LinkLine {
  id: string;
  title: string;
  detail: string;
  icon: string;
  picked: boolean;
  /** What opening it opens, for a relation's lines. */
  open?: LinkChip['kind'];
}

export interface LinkMenuOptions {
  property: Property;
  value: PropertyValue | undefined;
  /** Stores the new list of ids or people, or null for none. */
  pick(value: string[] | null): void;
  /** People whose name or address holds `search`, as the host lists them. */
  people(search: string): Promise<Person[]>;
  /** Opens a linked row, page or task. */
  open(kind: LinkChip['kind'], id: string): void;
  /** Says what went wrong. */
  showError(error: unknown): void;
}

export interface LinkMenu {
  readonly element: HTMLElement;
  focus(): void;
  /** The menu closed: answers still on their way are dropped. */
  close(): void;
}

const fold = (text: string) => text.toLocaleLowerCase();

/** Whether `line` holds every word of `typed`. */
const holds = (line: Pick<LinkLine, 'title' | 'detail'>, typed: string) => {
  const text = fold(`${line.title}\n${line.detail}`);
  return fold(typed)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

/**
 * A relation's lines for `typed`: what it links first, then what it could
 * link whose title holds every word, at most `MAX_FOUND` of those.
 */
export function relationLines(
  property: Property,
  value: readonly string[],
  typed: string,
): LinkLine[] {
  const line = (chip: LinkChip, picked: boolean): LinkLine => ({
    id: chip.id,
    title: chip.title,
    detail: '',
    icon: chip.icon ?? '',
    picked,
    open: chip.kind,
  });
  const linked = linkChips(property, value)
    .map((chip) => line(chip, true))
    .filter((l) => holds(l, typed));
  const found = linkCandidates(property)
    .filter((chip) => !value.includes(chip.id))
    .map((chip) => line(chip, false))
    .filter((l) => holds(l, typed))
    .slice(0, MAX_FOUND);
  return [...linked, ...found];
}

/**
 * A person property's lines: who it names first, then `people` it doesn't,
 * and the typed address or name as someone new when nobody has it.
 */
export function personLines(
  value: readonly string[],
  people: readonly Person[],
  typed: string,
): LinkLine[] {
  const named = value
    .map((ref) => {
      const parts = personParts(ref);
      return {
        id: ref,
        title: personWords(ref),
        detail: parts.kind === 'contact' && parts.name ? parts.address : '',
        icon: '',
        picked: true,
      };
    })
    .filter((line) => holds(line, typed));
  const others = people
    .filter((person) => !value.includes(person.ref))
    .map((person) => ({
      id: person.ref,
      title: person.name,
      detail: person.detail === person.name ? '' : person.detail,
      icon: '',
      picked: false,
    }))
    // The host's list may be for words typed before these.
    .filter((line) => holds(line, typed));
  const words = typed.replace(/\s+/g, ' ').trim();
  const ref = ADDRESS.test(words) ? contactRef('', words) : '';
  const known = [...named, ...others].some((line) => line.id === ref);
  const typedOne =
    ref && !known
      ? [{ id: ref, title: words, detail: 'New', icon: '', picked: false }]
      : [];
  return [...named, ...others, ...typedOne];
}

let menus = 0;

function comboField(property: Property, listId: string): HTMLInputElement {
  const person = property.type === 'person';
  const field = el('input', {
    className: 'field small choice-menu-field',
    type: 'text',
    placeholder: person ? 'Find a person or type an address' : 'Find to link',
  });
  field.setAttribute('role', 'combobox');
  field.setAttribute(
    'aria-label',
    `${property.name}: ${person ? 'find a person' : 'find something to link'}`,
  );
  field.setAttribute('aria-autocomplete', 'list');
  field.setAttribute('aria-expanded', 'true');
  field.setAttribute('aria-controls', listId);
  return field;
}

function lineElement(line: LinkLine, id: string): HTMLLIElement {
  const item = el('li', { id, className: 'choice-menu-item link-menu-item' });
  item.setAttribute('role', 'option');
  item.setAttribute('aria-selected', String(line.picked));
  const check = icon('check');
  check.classList.add('choice-menu-check');
  const title = el('span', {
    className: 'link-menu-title',
    textContent: line.title,
  });
  prependIcon(title, line.icon);
  item.append(check, title);
  if (line.detail) {
    item.append(
      el('span', { className: 'link-menu-detail', textContent: line.detail }),
    );
  }
  if (line.picked && line.open) item.title = 'Ctrl+Enter opens it';
  // Keep the keyboard in the field when a line is clicked.
  item.addEventListener('pointerdown', (event) => event.preventDefault());
  return item;
}

export function createLinkMenu(options: LinkMenuOptions): LinkMenu {
  const { property, pick } = options;
  const person = property.type === 'person';
  let value = Array.isArray(options.value) ? [...options.value] : [];
  let people: Person[] = [];
  let open = true;
  const asks = latestAnswer(() => open);
  const id = `link-menu-${++menus}`;
  const field = comboField(property, id);
  const list = el('ul', { id, className: 'choice-menu-list' });
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', property.name);
  list.setAttribute('aria-multiselectable', 'true');
  const hint = el('p', {
    className: 'link-menu-hint',
    textContent: person
      ? 'Enter adds or removes the person.'
      : 'Enter links or unlinks. Ctrl+Enter opens a linked one.',
  });
  let items: { element: HTMLElement; line: LinkLine }[] = [];
  let active = 0;

  function toggle(line: LinkLine): void {
    value = value.includes(line.id)
      ? value.filter((x) => x !== line.id)
      : [...value, line.id];
    pick(value.length > 0 ? value : null);
    field.value = '';
    draw();
    if (person) findPeople();
  }

  function draw(): void {
    const lines = person
      ? personLines(value, people, field.value)
      : relationLines(property, value, field.value);
    items = lines.map((line, index) => {
      const element = lineElement(line, `${id}-${index}`);
      element.addEventListener('click', () => toggle(line));
      return { element, line };
    });
    const none = el('li', {
      className: 'choice-menu-none',
      textContent: person ? 'Nobody matches.' : 'Nothing matches.',
    });
    none.setAttribute('role', 'presentation');
    list.replaceChildren(
      ...(items.length > 0 ? items.map((item) => item.element) : [none]),
    );
    active = Math.min(active, Math.max(items.length - 1, 0));
    mark();
  }

  function mark(): void {
    items.forEach((item, index) => {
      item.element.dataset.active = String(index === active);
    });
    const current = items[active];
    if (current) {
      field.setAttribute('aria-activedescendant', current.element.id);
      current.element.scrollIntoView({ block: 'nearest' });
    } else field.removeAttribute('aria-activedescendant');
  }

  function findPeople(): void {
    const asked = asks.ask();
    field.setAttribute('aria-busy', 'true');
    options
      .people(field.value)
      .then((found) => {
        if (asked.stale()) return;
        people = found;
        draw();
      })
      .catch((error: unknown) => {
        if (!asked.stale()) options.showError(error);
      })
      .finally(() => {
        if (!asked.stale()) field.removeAttribute('aria-busy');
      });
  }

  field.addEventListener('input', () => {
    active = 0;
    draw();
    if (person) findPeople();
  });
  field.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key] ?? 0;
    if (step !== 0 && items.length > 0) {
      event.preventDefault();
      active = (active + step + items.length) % items.length;
      mark();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const line = items[active]?.line;
    if (!line) return;
    if ((event.ctrlKey || event.metaKey) && line.open) {
      options.open(line.open, line.id);
    } else toggle(line);
  });
  draw();
  if (person) findPeople();
  return {
    element: el(
      'div',
      { className: 'choice-menu link-menu' },
      field,
      list,
      hint,
    ),
    focus: () => field.focus(),
    close: () => {
      open = false;
      asks.drop();
    },
  };
}
