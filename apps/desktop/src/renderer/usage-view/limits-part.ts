import type { UsageLimits, UsageRange } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { shareBar } from '../chart/share-bar.ts';
import { swatch } from '../chart/stacked-bars.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import {
  accountCard,
  hitRow,
  hitsTitle,
  limitsEmpty,
  unreportedCard,
  type AccountCard,
  type WindowLine,
} from './limits-lines.ts';

/*
 * The Usage view's Limits tab: a card per Claude and Codex account with a
 * meter per usage window, a card for the tools that report none, and the
 * limits reached over the range. Loads when shown and again as the tools
 * report, keeping what it shows until the new answer comes.
 */

export interface LimitsPart {
  readonly element: HTMLElement;
  /**
   * Shows the windows and the limits reached over `range`, loading them
   * anew, or (`on` false) hides them and drops what is on its way.
   */
  sync(on: boolean, range: UsageRange): void;
  /** The host heard of new windows: loads again, at most every two seconds. */
  changed(): void;
  /** Draws again, as reset times pass. */
  redraw(): void;
}

/** Least time between two loads while the tools report. */
const RELOAD_MS = 2_000;

const heading = (text: string) =>
  el('h2', { className: 'usage-heading', textContent: text });

function meter(line: WindowLine, color: string): HTMLElement {
  const bar = shareBar(
    [
      {
        value: line.value,
        color:
          line.level === 'reached'
            ? 'danger'
            : line.level === 'high'
              ? 'status-doing'
              : color,
      },
    ],
    100,
  );
  const wrap = el('div', { className: 'usage-meter' }, bar);
  wrap.setAttribute('role', 'meter');
  wrap.setAttribute('aria-valuemin', '0');
  wrap.setAttribute('aria-valuemax', '100');
  wrap.setAttribute('aria-valuenow', String(line.value));
  wrap.setAttribute('aria-label', line.label);
  return wrap;
}

function windowItem(line: WindowLine, color: string): HTMLElement {
  return el(
    'li',
    { className: `usage-window ${line.level}` },
    el('span', { className: 'usage-window-name', textContent: line.name }),
    meter(line, color),
    el('span', {
      className: 'usage-window-percent',
      textContent: line.percent,
    }),
    el('span', { className: 'usage-window-reset', textContent: line.reset }),
  );
}

function cardItem(card: AccountCard): HTMLElement {
  const head = el(
    'div',
    { className: 'usage-limit-head' },
    swatch(card.color),
    el('h3', { className: 'usage-limit-tool', textContent: card.tool }),
    el('span', { className: 'usage-limit-detail', textContent: card.detail }),
    el('span', { className: 'usage-limit-as-of', textContent: card.asOf }),
  );
  const body: HTMLElement[] = [];
  if (card.windows.length > 0)
    body.push(
      el(
        'ul',
        { className: 'usage-windows' },
        ...card.windows.map((line) => windowItem(line, card.color)),
      ),
    );
  if (card.note)
    body.push(
      el('p', { className: 'usage-limit-note', textContent: card.note }),
    );
  return el('section', { className: 'usage-limit' }, head, ...body);
}

function hitsTable(limits: UsageLimits, now: Date): HTMLElement {
  if (limits.hits.length === 0)
    return el('p', {
      className: 'usage-limit-note',
      textContent: 'No limit was reached in this range.',
    });
  const th = (text: string, className = '') =>
    el('th', { textContent: text, className, scope: 'col' });
  const td = (text: string, className = '') =>
    el('td', { textContent: text, className });
  return el(
    'table',
    { className: 'usage-breakdown-table usage-limit-hits' },
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        th('Account'),
        th('Window'),
        th('Reached', 'usage-number'),
        th('Waited', 'usage-number'),
        th('Runs stopped', 'usage-number'),
      ),
    ),
    el(
      'tbody',
      {},
      ...limits.hits.map((hit) => {
        const row = hitRow(hit, now);
        return el(
          'tr',
          {},
          td(row.account, 'usage-line-name'),
          td(row.window),
          td(row.reached, 'usage-number'),
          td(row.waited, 'usage-number'),
          td(row.runs, 'usage-number'),
        );
      }),
    ),
  );
}

export function createLimitsPart({
  api,
  now = () => new Date(),
}: {
  api: Pick<AriadneBridge, 'call'>;
  now?: () => Date;
}): LimitsPart {
  let visible = false;
  let range: UsageRange = '30d';
  let shown: UsageLimits | undefined;
  const loads = latestAnswer(() => visible);
  let lastLoad = 0;
  let reload: ReturnType<typeof setTimeout> | undefined;

  const statusText = el('span');
  const retry = button('Try again', () => load(), { className: 'small' });
  const status = el('div', { className: 'usage-status' }, statusText, retry);
  status.setAttribute('role', 'status');
  status.hidden = true;
  const cards = el('div', { className: 'usage-limits' });
  const hits = el('section', { className: 'usage-limit-reached' });
  const element = el(
    'div',
    { className: 'usage-limits-tab' },
    status,
    cards,
    hits,
  );
  element.hidden = true;

  function showStatus(state: 'loading' | 'idle' | { error: string }): void {
    status.hidden = state === 'idle';
    retry.hidden = typeof state !== 'object';
    status.classList.toggle('error', typeof state === 'object');
    statusText.textContent =
      typeof state === 'object'
        ? `Could not load limits: ${state.error}`
        : 'Loading limits…';
  }

  function draw(): void {
    if (!shown) return;
    const at = now();
    const empty = limitsEmpty(shown);
    const other = unreportedCard(shown.unreported);
    cards.replaceChildren(
      ...(empty
        ? [el('p', { className: 'usage-limit-note', textContent: empty })]
        : []),
      ...shown.accounts.map((account) => cardItem(accountCard(account, at))),
      ...(other
        ? [
            el(
              'section',
              { className: 'usage-limit' },
              el(
                'div',
                { className: 'usage-limit-head' },
                el('h3', {
                  className: 'usage-limit-tool',
                  textContent: other.title,
                }),
              ),
              el('p', {
                className: 'usage-limit-note',
                textContent: other.text,
              }),
            ),
          ]
        : []),
    );
    hits.replaceChildren(heading(hitsTitle(shown.range)), hitsTable(shown, at));
  }

  function load(): void {
    clearTimeout(reload);
    reload = undefined;
    if (!visible) return;
    lastLoad = Date.now();
    const asked = loads.ask();
    if (shown?.range !== range) showStatus('loading');
    api.call('usage.limits', { range }).then(
      (answer) => {
        if (asked.stale()) return;
        shown = answer;
        showStatus('idle');
        draw();
      },
      (error: unknown) => {
        if (!asked.stale()) showStatus({ error: errorText(error) });
      },
    );
  }

  return {
    element,
    sync(on, next) {
      visible = on;
      range = next;
      element.hidden = !on;
      if (on) load();
      else {
        clearTimeout(reload);
        reload = undefined;
        loads.drop();
      }
    },
    changed() {
      if (!visible || reload !== undefined) return;
      const wait = Math.max(0, lastLoad + RELOAD_MS - Date.now());
      reload = setTimeout(load, wait);
    },
    redraw() {
      if (visible) draw();
    },
  };
}
