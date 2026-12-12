import type { DatabaseViewSettings, Property } from '@ariadne/contracts';
import { orderedProperties } from '@ariadne/database';
import { button, el } from '../../dom.ts';
import { withHidden } from './view-columns.ts';

/*
 * The Display menu's columns part (#997): Wrap long text, and a box per
 * property to show or hide it, with Show all and Hide all. A database's
 * view and the task table (#1172) both use it.
 */

/** The settings this part reads and changes. */
export type ColumnSettings = Pick<
  DatabaseViewSettings,
  'order' | 'hidden' | 'wrap'
>;

/** Applies a change, then gives the keyboard to the control keyed `focus`. */
export type ApplyColumns = (
  change: <S extends ColumnSettings>(settings: S) => S,
  focus: string,
) => void;

export const keyed = <E extends HTMLElement>(element: E, key: string): E => {
  element.dataset.focusKey = key;
  return element;
};

const label = (text: string) =>
  el('span', { className: 'task-filter-name', textContent: text });

export const displayLine = (text: string, control: HTMLElement) =>
  el('div', { className: 'db-display-line' }, label(text), control);

/** A box that turns something on or off, keyed `key`. */
export function displayCheck(
  text: string,
  on: boolean,
  key: string,
  changed: (on: boolean) => void,
): HTMLElement {
  const box = keyed(el('input', { type: 'checkbox', checked: on }), key);
  box.addEventListener('change', () => changed(box.checked));
  return el('label', { className: 'db-display-check' }, box, text);
}

/** Wrap long text, then the properties shown, for `properties` under `settings`. */
export function columnsPart(
  properties: readonly Property[],
  settings: ColumnSettings,
  apply: ApplyColumns,
): HTMLElement[] {
  const hidden = new Set(settings.hidden);
  const ordered = orderedProperties(properties, settings);
  const boxes = ordered.map((property) => {
    const key = `show-${property.id}`;
    return displayCheck(property.name, !hidden.has(property.id), key, (on) =>
      apply((s) => withHidden(s, property.id, !on), key),
    );
  });
  const all = (show: boolean) => () =>
    apply(
      (s) => ({ ...s, hidden: show ? [] : ordered.map((p) => p.id) }),
      show ? 'show-all' : 'hide-all',
    );
  const quiet = { className: 'quiet small' };
  const showAll = keyed(button('Show all', all(true), quiet), 'show-all');
  const hideAll = keyed(button('Hide all', all(false), quiet), 'hide-all');
  const list = el('div', { className: 'db-display-properties' }, ...boxes);
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Properties shown');
  const empty = el('p', {
    className: 'db-filter-empty',
    textContent: 'No properties yet.',
  });
  const wrap = displayCheck('Wrap long text', settings.wrap, 'wrap', (on) =>
    apply((s) => ({ ...s, wrap: on }), 'wrap'),
  );
  return [
    wrap,
    el(
      'div',
      { className: 'db-display-section' },
      displayLine(
        'Properties shown',
        el('span', { className: 'db-display-pair' }, showAll, hideAll),
      ),
      ordered.length > 0 ? list : empty,
    ),
  ];
}
