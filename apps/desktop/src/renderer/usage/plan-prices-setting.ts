import {
  CONNECTION_DEFAULT_NAMES,
  connectionHarness,
  MAX_PLAN_USD,
  PlanPrice,
  RunHarness,
  type ConnectionId,
  type PlanPrices,
} from '@ariadne/contracts';
import {
  addedConnections,
  nameOf,
  onConnectionNames,
} from '../connection-names.ts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import type {
  SettingsContext,
  SettingsPart,
} from '../settings/settings-section.ts';

/**
 * What the user typed as a monthly price: a number of dollars, with or
 * without `$`, with a decimal point or comma (`17,50`) and thousands
 * grouped by commas (`1,000`); null for none (empty or nothing); undefined
 * when it can't be read.
 */
export function readPlanPrice(typed: string): number | null | undefined {
  const text = typed.trim().replace(/^\$\s*/, '');
  if (text === '') return null;
  // A comma before one or two last digits is a decimal comma.
  const decimal = /^\d{1,6},\d{1,2}$/.test(text)
    ? text.replace(',', '.')
    : text;
  const plain = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(decimal)
    ? decimal.replace(/,/g, '')
    : decimal;
  if (!/^\d{1,6}(\.\d{0,2})?$|^\.\d{1,2}$/.test(plain)) return undefined;
  const usd = Number(plain);
  if (usd === 0) return null;
  const parsed = PlanPrice.safeParse(usd);
  return parsed.success ? parsed.data : undefined;
}

/** A stored price as the field shows it: `20`, `17.50`; '' for none. */
export function planPriceText(usd: number | undefined): string {
  if (usd === undefined) return '';
  return Number.isInteger(usd) ? String(usd) : usd.toFixed(2);
}

/** Every account that can have a plan: each tool's own, then the added. */
function accounts(): ConnectionId[] {
  return [
    ...RunHarness.options,
    ...addedConnections().map((connection) => connection.id),
  ];
}

/** The field's label: the account's name, and its tool when renamed. */
function accountLabel(id: ConnectionId): string {
  const name = nameOf(id);
  const tool = CONNECTION_DEFAULT_NAMES[connectionHarness(id)];
  return name === tool ? name : `${name} (${tool})`;
}

interface PriceRow {
  id: ConnectionId;
  element: HTMLElement;
  input: HTMLInputElement;
  /** Says why what was typed can't be saved; '' clears it. */
  say(text: string): void;
  /** Shows the stored price, unless the user is typing in it. */
  show(prices: PlanPrices): void;
  /** Names the account again, after a rename. */
  rename(): void;
}

/**
 * One account's field: `$ [20] per month`. Enter and leaving call `save`;
 * Escape puts back the stored price.
 */
function createRow(
  id: ConnectionId,
  { stored, save }: { stored: () => PlanPrices; save: (row: PriceRow) => void },
): PriceRow {
  const input = el('input', {
    type: 'text',
    className: 'field usage-plan-price',
    id: `usage-plan-${id}`,
    inputMode: 'decimal',
    autocomplete: 'off',
    placeholder: 'No plan',
    value: planPriceText(stored()[id]),
  });
  const label = el('label', { htmlFor: input.id });
  const status = el('span', {
    className: 'usage-plan-error',
    id: `usage-plan-${id}-error`,
  });
  status.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', status.id);
  const row: PriceRow = {
    id,
    input,
    element: el(
      'li',
      { className: 'usage-plan' },
      label,
      el(
        'span',
        { className: 'usage-plan-amount' },
        el('span', { textContent: '$', ariaHidden: 'true' }),
        input,
        el('span', { textContent: 'per month' }),
      ),
      status,
    ),
    say: (text) => (status.textContent = text),
    show(next) {
      if (document.activeElement === input) return;
      input.value = planPriceText(next[id]);
      status.textContent = '';
    },
    rename() {
      label.textContent = accountLabel(id);
    },
  };
  row.rename();
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      save(row);
      return;
    }
    const was = planPriceText(stored()[id]);
    if (event.key !== 'Escape' || input.value === was) return;
    // Puts the stored price back; a second Escape goes on as usual.
    event.preventDefault();
    event.stopPropagation();
    input.value = was;
    row.say('');
  });
  input.addEventListener('blur', () => save(row));
  return row;
}

/**
 * Settings › Usage › Plan prices: what each AI account's plan costs per
 * month, which the Usage view compares this month's use at API prices
 * with. A field per account saves on Enter and when left; empty takes the
 * price away, and Escape puts back the stored one.
 */
export function mountPlanPrices(
  root: HTMLElement,
  {
    api,
    onError,
    connected,
  }: Pick<SettingsContext, 'api' | 'onError' | 'connected'>,
): SettingsPart {
  const heading = el('h3', {
    className: 'settings-subhead',
    id: 'usage-plans',
    tabIndex: -1,
    textContent: 'Plan prices',
  });
  const help = el('p', {
    className: 'settings-intro',
    textContent:
      'What each account’s plan costs per month, in dollars. On its Cost tab, Usage sets this month’s use at API prices beside what the plans cost. Leave a field empty for an account you don’t pay for.',
  });
  const list = el('ul', { className: 'usage-plans-list' });
  root.append(heading, help, list);

  let shown = false;
  let prices: PlanPrices = {};
  const rows = new Map<ConnectionId, PriceRow>();
  const loads = latestAnswer(() => shown);

  /** Sends what a field holds when it differs from the stored price. */
  function save(row: PriceRow): void {
    const usd = readPlanPrice(row.input.value);
    if (usd === undefined) {
      row.say(
        `Type an amount up to ${MAX_PLAN_USD.toLocaleString('en')}, such as 20`,
      );
      return;
    }
    row.say('');
    if (usd === (prices[row.id] ?? null)) {
      row.input.value = planPriceText(prices[row.id]);
      return;
    }
    // Newer than any list on its way.
    loads.drop();
    api.call('usage.setPlan', { account: row.id, usd }).then(
      (answer) => {
        draw(answer);
        if (document.activeElement !== row.input)
          row.input.value = planPriceText(answer[row.id]);
      },
      (error: unknown) => {
        // What was typed stays, to try again.
        row.say('Not saved; try again');
        onError(
          new Error(`Could not save the plan price: ${errorText(error)}`),
        );
      },
    );
  }

  /** A row per account: new ones in, removed ones out, focus kept. */
  function drawRows(): void {
    const now = accounts();
    for (const [id, row] of rows)
      if (!now.includes(id)) {
        row.element.remove();
        rows.delete(id);
      }
    for (const id of now) {
      const row = rows.get(id) ?? createRow(id, { stored: () => prices, save });
      rows.set(id, row);
      row.rename();
      if (row.element.parentElement !== list) list.append(row.element);
    }
  }

  function draw(next: PlanPrices): void {
    prices = next;
    for (const row of rows.values()) row.show(next);
  }

  function load(): void {
    if (!shown || !connected()) return;
    const mine = loads.ask();
    api.call('usage.plans', undefined).then(
      (answer) => {
        if (!mine.stale()) draw(answer);
      },
      (error: unknown) => {
        if (!mine.stale()) onError(error);
      },
    );
  }

  drawRows();
  // Settings lives as long as the window: accounts added, removed or
  // renamed anywhere show here.
  onConnectionNames(drawRows);
  api.onHostEvent((event) => {
    if (event.event !== 'usage.plansChanged') return;
    loads.drop();
    draw(event.data);
  });

  return {
    show() {
      shown = true;
      load();
    },
    hide() {
      shown = false;
      loads.drop();
    },
    setConnected(isConnected) {
      if (isConnected) load();
    },
  };
}
