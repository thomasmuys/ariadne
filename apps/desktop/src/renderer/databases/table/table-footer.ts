import {
  CALCULATION_NAMES,
  type Calculation,
  type DatabaseRow,
} from '@ariadne/contracts';
import { calculate, calculationsFor, type Field } from '@ariadne/database';
import { el } from '../../dom.ts';
import { createMenuButton, type MenuChoice } from '../../menu-button.ts';
import { chosenFor, type ColumnCalculations } from './calculations.ts';

/*
 * A database table's footer (#996): under each column, the calculation
 * chosen for it over the rows shown, picked from a menu of those its type
 * has. Columns without one show Calculate while pointed at or focused.
 */

export interface FooterOptions {
  /** Where the footer's menus live while closed. */
  menus: HTMLElement;
  /** The panel menus never run past. */
  within(): Element | null;
  /** Shows `calculation` under `column` (undefined for none). */
  choose(column: string, calculation: Calculation | undefined): void;
}

export interface TableFooter {
  readonly row: HTMLTableRowElement;
  /** Draws a cell per field, for `rows` and the choices made. */
  draw(
    fields: readonly Field[],
    rows: readonly DatabaseRow[],
    choices: ColumnCalculations,
  ): void;
  /** Opens column `id`'s menu, if it shows. */
  open(id: string): void;
  /** Closes an open menu. */
  close(): void;
}

interface CalcChoice extends MenuChoice {
  calculation: Calculation | undefined;
}

/** "Sum 42", or Calculate when nothing is chosen. */
export function footerText(
  field: Field,
  rows: readonly DatabaseRow[],
  chosen: Calculation | undefined,
): string {
  if (!chosen) return 'Calculate';
  const { text } = calculate(rows, field, chosen);
  return `${CALCULATION_NAMES[chosen]} ${text || '–'}`;
}

export function createTableFooter(options: FooterOptions): TableFooter {
  const row = el('tr', { className: 'db-foot' });
  /** The fields drawn, so a menu built for them is reused. */
  let drawnFor = '';
  let menus: { id: string; close(): void; button: HTMLButtonElement }[] = [];

  function build(fields: readonly Field[], choices: () => ColumnCalculations) {
    for (const menu of menus) menu.close();
    options.menus.replaceChildren();
    menus = fields.map((field) => {
      const button = el('button', { type: 'button', className: 'db-calc' });
      button.tabIndex = -1;
      button.dataset.column = field.id;
      const menu = el('ul', { className: 'menu' });
      options.menus.append(menu);
      const made = createMenuButton<CalcChoice>({
        button,
        menu,
        label: `Calculate ${field.name}`,
        floating: true,
        within: options.within,
        choices: () => {
          const chosen = chosenFor(choices(), field);
          return [
            { label: 'None', calculation: undefined, checked: !chosen },
            ...calculationsFor(field.type).map((calculation) => ({
              label: CALCULATION_NAMES[calculation],
              calculation,
              checked: calculation === chosen,
            })),
          ];
        },
        choose: (choice) => options.choose(field.id, choice.calculation),
      });
      return { id: field.id, close: made.close, button };
    });
    const cells = menus.map(({ button }) => el('td', {}, button));
    // Under the rows' boxes, an empty cell.
    row.replaceChildren(
      el('td', { className: 'db-select' }),
      ...cells,
      el('td', { className: 'db-filler' }),
    );
  }

  let current: ColumnCalculations = new Map();
  return {
    row,
    draw(fields, rows, choices) {
      current = choices;
      const look = fields.map((f) => `${f.id}:${f.type}`).join('\n');
      if (look !== drawnFor) build(fields, () => current);
      drawnFor = look;
      fields.forEach((field, at) => {
        const button = menus[at]?.button;
        if (!button) return;
        const chosen = chosenFor(choices, field);
        button.textContent = footerText(field, rows, chosen);
        button.dataset.chosen = String(chosen !== undefined);
        button.title = `Choose what to calculate for ${field.name}`;
      });
    },
    open(id) {
      const button = menus.find((menu) => menu.id === id)?.button;
      button?.scrollIntoView({ block: 'nearest' });
      button?.click();
    },
    close() {
      for (const menu of menus) menu.close();
    },
  };
}
