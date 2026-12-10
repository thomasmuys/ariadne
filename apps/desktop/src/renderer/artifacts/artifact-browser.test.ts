// @vitest-environment happy-dom
import type { ArtifactSummary } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createArtifactBrowser, matchArtifacts } from './artifact-browser.ts';

afterEach(() => document.body.replaceChildren());

const artifact = (id: string, title: string): ArtifactSummary => ({
  id,
  title,
  network: false,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
});
const CALC = artifact(
  '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10',
  'Damage calculator',
);
const CHART = artifact('00000000-0000-4000-8000-000000000002', 'Loot chart');

function setUp(list: ArtifactSummary[] = [CALC, CHART]) {
  let artifacts = list;
  const options = {
    artifacts: () => artifacts,
    ready: () => true,
    open: vi.fn(),
    rename: vi.fn(async () => {}),
    remove: vi.fn(async (id: string) => {
      artifacts = artifacts.filter((a) => a.id !== id);
    }),
  };
  const browser = createArtifactBrowser(options);
  const opener = document.createElement('button');
  document.body.append(opener, browser.element);
  opener.focus();
  const find = browser.element.querySelector<HTMLInputElement>(
    'input[type="search"]',
  )!;
  const rows = () =>
    [...browser.element.querySelectorAll('.artifact-browser-row')].map(
      (row) =>
        row.querySelector<HTMLInputElement>('input')?.value ??
        row.querySelector('.artifact-browser-name')?.textContent,
    );
  const press = (name: string) =>
    browser.element
      .querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
      .click();
  return { browser, options, opener, find, rows, press };
}

const typeIn = (input: HTMLInputElement, text: string) => {
  input.value = text;
  input.dispatchEvent(new Event('input'));
};
const key = (target: HTMLElement, name: string) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true }),
  );

describe('matchArtifacts', () => {
  it('finds artifacts by any part of their title, whatever the case', () => {
    expect(matchArtifacts([CALC, CHART], ' CALC ')).toEqual([CALC]);
    expect(matchArtifacts([CALC, CHART], '')).toEqual([CALC, CHART]);
  });
});

describe('artifact browser', () => {
  it('lists every artifact to open, rename or delete, and gives focus back', async () => {
    const { browser, options, opener, find, rows, press } = setUp();
    browser.browse();
    expect(browser.element.hidden).toBe(false);
    expect(document.activeElement).toBe(find);
    expect(rows()).toEqual(['Damage calculator', 'Loot chart']);

    const name = browser.element.querySelector<HTMLInputElement>(
      'input[aria-label="Title of Loot chart"]',
    )!;
    name.value = 'Loot table';
    key(name, 'Enter');
    expect(options.rename).toHaveBeenCalledWith(CHART.id, 'Loot table');

    // Delete asks for a second press.
    press('Delete Loot chart');
    expect(options.remove).not.toHaveBeenCalled();
    press('Confirm delete Loot chart');
    expect(options.remove).toHaveBeenCalledWith(CHART.id);
    await vi.waitFor(() =>
      expect(
        browser.element.querySelector('[role="status"]')?.textContent,
      ).toBe('Loot chart deleted.'),
    );
    browser.refresh();
    expect(rows()).toEqual(['Damage calculator']);

    press('Open Damage calculator');
    expect(browser.element.hidden).toBe(true);
    expect(options.open).toHaveBeenCalledWith(CALC.id);
    expect(document.activeElement).toBe(opener);
  });

  it('leaves the rows as they are when a refresh brings nothing new', () => {
    const { browser } = setUp();
    browser.browse();
    const name = browser.element.querySelector(
      'input[aria-label="Title of Loot chart"]',
    );
    browser.refresh();
    expect(
      browser.element.querySelector('input[aria-label="Title of Loot chart"]'),
    ).toBe(name);
  });

  it('keeps a late answer from showing in the dialog opened after it', async () => {
    const { browser, options } = setUp();
    let fail: (error: Error) => void = () => {};
    options.rename.mockImplementation(
      () => new Promise<void>((_, reject) => (fail = reject)),
    );
    browser.browse();
    const name = browser.element.querySelector<HTMLInputElement>(
      'input[aria-label="Title of Loot chart"]',
    )!;
    name.value = 'Loot table';
    key(name, 'Enter');
    key(name, 'Escape');
    browser.browse();
    fail(new Error('That artifact is gone'));
    await Promise.resolve();
    await Promise.resolve();
    expect(browser.element.querySelector('[role="alert"]')?.textContent).toBe(
      '',
    );
  });

  it('refuses a blank title and puts the old one back', () => {
    const { browser, options } = setUp();
    browser.browse();
    const name = browser.element.querySelector<HTMLInputElement>(
      'input[aria-label="Title of Loot chart"]',
    )!;
    name.value = '   ';
    name.dispatchEvent(new Event('blur'));
    expect(options.rename).not.toHaveBeenCalled();
    expect(name.value).toBe('Loot chart');
    expect(browser.element.querySelector('[role="alert"]')?.textContent).toBe(
      'Give the artifact a title.',
    );
  });

  it('picks the artifact clicked, or the first match on Enter', async () => {
    const { browser, find, rows } = setUp();
    const first = browser.pick();
    browser.element
      .querySelectorAll<HTMLButtonElement>('.artifact-browser-pick')[1]!
      .click();
    await expect(first).resolves.toEqual({ id: CHART.id, title: 'Loot chart' });
    expect(browser.element.hidden).toBe(true);

    const second = browser.pick();
    typeIn(find, 'damage');
    expect(rows()).toEqual(['Damage calculator']);
    key(find, 'Enter');
    await expect(second).resolves.toEqual({
      id: CALC.id,
      title: 'Damage calculator',
    });
  });

  it('picks nothing on Escape, and says when nothing matches', async () => {
    const { browser, find, opener } = setUp();
    const picked = browser.pick();
    typeIn(find, 'sword');
    expect(browser.element.querySelector('[role="status"]')?.textContent).toBe(
      'No artifact matches.',
    );
    expect(
      browser.element.querySelector('.empty-state-text')?.textContent,
    ).toBe('No artifact’s title holds “sword”.');
    key(find, 'Escape');
    await expect(picked).resolves.toBeUndefined();
    expect(document.activeElement).toBe(opener);
  });

  it('says how to make one when there are none', () => {
    const { browser, find } = setUp([]);
    browser.browse();
    expect(find.hidden).toBe(true);
    expect(
      browser.element.querySelector('.empty-state-text')?.textContent,
    ).toMatch(/Ask in Chat/);
  });
});
