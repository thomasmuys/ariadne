// @vitest-environment happy-dom
import type { HostEvent, PlanPrices } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetConnectionNames,
  useConnectionNames,
} from '../connection-names.ts';
import type { SettingsContext } from '../settings/settings-section.ts';
import {
  mountPlanPrices,
  planPriceText,
  readPlanPrice,
} from './plan-prices-setting.ts';

describe('a typed plan price', () => {
  it('reads dollars with or without a sign, commas and cents', () => {
    expect(readPlanPrice('20')).toBe(20);
    expect(readPlanPrice(' $200 ')).toBe(200);
    expect(readPlanPrice('$ 1,000.5')).toBe(1000.5);
    expect(readPlanPrice('17.50')).toBe(17.5);
    expect(readPlanPrice('.99')).toBe(0.99);
    expect(readPlanPrice('17,50')).toBe(17.5);
    expect(readPlanPrice('21,9')).toBe(21.9);
    expect(readPlanPrice('1,000')).toBe(1000);
  });

  it('takes empty and nothing as no plan, and refuses the rest', () => {
    expect(readPlanPrice('')).toBeNull();
    expect(readPlanPrice('0')).toBeNull();
    expect(readPlanPrice('twenty')).toBeUndefined();
    expect(readPlanPrice('-20')).toBeUndefined();
    expect(readPlanPrice('20.505')).toBeUndefined();
    expect(readPlanPrice('99999')).toBeUndefined();
    expect(readPlanPrice('1,0,0')).toBeUndefined();
    expect(readPlanPrice('10,00,0')).toBeUndefined();
  });

  it('shows whole dollars bare and cents to two places', () => {
    expect(planPriceText(undefined)).toBe('');
    expect(planPriceText(20)).toBe('20');
    expect(planPriceText(17.5)).toBe('17.50');
  });
});

describe('Settings › Usage › Plan prices', () => {
  afterEach(() => {
    document.body.replaceChildren();
    resetConnectionNames();
  });

  function mount(stored: PlanPrices = {}) {
    const root = document.createElement('div');
    document.body.append(root);
    let prices: PlanPrices = { ...stored };
    const errors: unknown[] = [];
    let listener: (event: HostEvent) => void = () => {};
    const call = vi.fn(
      (method: string, params?: { account: string; usd: number | null }) => {
        if (method === 'usage.plans') return Promise.resolve(prices);
        if (!params) return Promise.reject(new Error('no params'));
        const next: PlanPrices = { ...prices };
        const account = params.account as keyof PlanPrices;
        if (params.usd === null) delete next[account];
        else next[account] = params.usd;
        prices = next;
        return Promise.resolve(prices);
      },
    );
    const context = {
      api: {
        call,
        onHostEvent: (on: (event: HostEvent) => void) => {
          listener = on;
          return () => {};
        },
      },
      onError: (error: unknown) => errors.push(error),
      connected: () => true,
    } as unknown as Pick<SettingsContext, 'api' | 'onError' | 'connected'>;
    const part = mountPlanPrices(root, context);
    part.show?.();
    const field = (id: string) =>
      root.querySelector<HTMLInputElement>(`#usage-plan-${id}`);
    const push = (data: PlanPrices) =>
      listener({ type: 'event', event: 'usage.plansChanged', data });
    return { root, call, errors, field, push };
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve));

  function type(input: HTMLInputElement | null, text: string, key = 'Enter') {
    if (!input) throw new Error('no field');
    input.focus();
    input.value = text;
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  }

  it('lists every account that can have a plan, by its name, and shows the stored prices', async () => {
    useConnectionNames({ claude: 'Work Claude' }, [
      {
        id: 'codex-abcd1234',
        harness: 'codex',
        name: 'Home Codex',
        folder: '/home/me/.codex-home',
        own: true,
      },
    ]);
    const { root, field } = mount({ claude: 200, 'codex-abcd1234': 22.5 });
    await flush();
    expect(
      [...root.querySelectorAll('.usage-plan label')].map(
        (label) => label.textContent,
      ),
    ).toEqual([
      'Work Claude (Claude Code)',
      'Codex',
      'Gemini CLI',
      'Antigravity CLI',
      'Copilot CLI',
      'Home Codex (Codex)',
    ]);
    expect(field('local')).toBeNull();
    expect(field('claude')?.value).toBe('200');
    expect(field('codex-abcd1234')?.value).toBe('22.50');
    expect(field('codex')?.value).toBe('');
  });

  it('saves on Enter, takes a price away when emptied, and says what it can’t read', async () => {
    const { call, field, root } = mount({ claude: 200 });
    await flush();
    type(field('codex'), '$20');
    await flush();
    expect(call).toHaveBeenCalledWith('usage.setPlan', {
      account: 'codex',
      usd: 20,
    });
    type(field('claude'), '');
    await flush();
    expect(call).toHaveBeenCalledWith('usage.setPlan', {
      account: 'claude',
      usd: null,
    });
    type(field('gemini'), 'lots');
    await flush();
    expect(root.querySelector('#usage-plan-gemini-error')?.textContent).toBe(
      'Type an amount up to 10,000, such as 20',
    );
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('saves when left, but not when nothing changed', async () => {
    const { call, field } = mount({ claude: 200 });
    await flush();
    field('claude')?.focus();
    field('claude')?.blur();
    expect(call).toHaveBeenCalledTimes(1);
    const input = field('copilot');
    input?.focus();
    if (input) input.value = '10';
    input?.blur();
    await flush();
    expect(call).toHaveBeenLastCalledWith('usage.setPlan', {
      account: 'copilot',
      usd: 10,
    });
  });

  it('puts the stored price back on Escape', async () => {
    const { call, field } = mount({ claude: 200 });
    await flush();
    type(field('claude'), '999', 'Escape');
    expect(field('claude')?.value).toBe('200');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('follows prices set in another window, but not under the user’s hand', async () => {
    const { field, push } = mount();
    await flush();
    field('codex')?.focus();
    push({ claude: 100, codex: 20 });
    expect(field('claude')?.value).toBe('100');
    expect(field('codex')?.value).toBe('');
  });
});
