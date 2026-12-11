// @vitest-environment happy-dom
import type { ConversationMessage, Page } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../../notice.ts';
import { createSaveToPage } from './save-to-page.ts';

const page = (id: string, title: string, updatedAt: string): Page =>
  ({
    id,
    title,
    updatedAt,
    isTemplate: false,
  }) as Page;

const KNOTS = '00000000-0000-4000-8000-0000000000b1';
const TRIP = '00000000-0000-4000-8000-0000000000b2';
const MADE = '00000000-0000-4000-8000-0000000000b3';

const answer = {
  id: 7,
  role: 'assistant',
  text: 'A bowline holds a loop.',
} as ConversationMessage;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => document.body.replaceChildren());

function setUp({ tooLong = false } = {}) {
  const errors: unknown[] = [];
  const call = vi.fn((method: string) => {
    if (method === 'conversations.saveToPage' && tooLong)
      return Promise.reject(new Error('That answer is too long for a page.'));
    if (method === 'pages.create')
      return Promise.resolve(page(MADE, 'Rope notes', '2026-12-11'));
    if (method === 'conversations.saveToPage')
      return Promise.resolve({ undo: 'AAE=' });
    return Promise.resolve({});
  });
  const notices: { text: string; action?: NoticeAction }[] = [];
  const closed = vi.fn();
  const saveTo = createSaveToPage({ call } as never, {
    pages: () => [
      page(KNOTS, 'Knots', '2026-12-01'),
      page(TRIP, 'Climbing trip', '2026-12-05'),
    ],
    currentPage: () => KNOTS,
    project: () => undefined,
    showNotice: (text, action) =>
      notices.push({ text, ...(action ? { action } : {}) }),
    onError: (error) => {
      if (!tooLong) throw error;
      errors.push(error);
    },
    closed,
  });
  const opener = saveTo.button(answer);
  document.body.append(opener);
  const find = () =>
    document.querySelector<HTMLInputElement>('.chat-save-page input')!;
  const options = () =>
    [...document.querySelectorAll('.chat-save-page [role="option"]')].map(
      (option) => option.textContent,
    );
  const key = (name: string) =>
    find().dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true }),
    );
  return { call, notices, errors, closed, saveTo, opener, find, options, key };
}

describe('Save to page', () => {
  it('lists the page open behind first, and saves to the one chosen, with Undo', async () => {
    const t = setUp();
    t.opener.click();
    expect(t.saveTo.isOpen).toBe(true);
    expect(document.activeElement).toBe(t.find());
    expect(t.opener.getAttribute('aria-expanded')).toBe('true');
    expect(t.options()).toEqual(['Knots', 'Climbing trip']);
    t.key('ArrowDown');
    t.key('Enter');
    await flush();
    expect(t.saveTo.isOpen).toBe(false);
    expect(t.closed).toHaveBeenCalled();
    expect(document.activeElement).toBe(t.opener);
    expect(t.call).toHaveBeenCalledWith('conversations.saveToPage', {
      answerId: 7,
      pageId: TRIP,
    });
    expect(t.notices[0]?.text).toBe('Saved the answer to “Climbing trip”.');
    t.notices[0]?.action?.run();
    expect(t.call).toHaveBeenLastCalledWith('pages.update', {
      id: TRIP,
      update: 'AAE=',
    });
    // The page saved to comes first next time.
    t.opener.click();
    expect(t.options()[0]).toBe('Climbing trip');
  });

  it('makes a new page with the typed name, and Undo moves it to the trash', async () => {
    const t = setUp();
    t.opener.click();
    t.find().value = 'Rope notes';
    t.find().dispatchEvent(new Event('input'));
    expect(t.options()).toEqual(['New page “Rope notes”']);
    t.key('Enter');
    await flush();
    expect(t.call).toHaveBeenCalledWith('pages.create', {
      title: 'Rope notes',
      projectId: null,
    });
    expect(t.call).toHaveBeenCalledWith('conversations.saveToPage', {
      answerId: 7,
      pageId: MADE,
    });
    t.notices[0]?.action?.run();
    expect(t.call).toHaveBeenLastCalledWith('pages.delete', { id: MADE });
  });

  it('trashes a page made for an answer it could not save', async () => {
    const t = setUp({ tooLong: true });
    t.opener.click();
    t.find().value = 'Rope notes';
    t.find().dispatchEvent(new Event('input'));
    t.key('Enter');
    await flush();
    expect(t.errors).toHaveLength(1);
    expect(t.notices).toEqual([]);
    expect(t.call).toHaveBeenLastCalledWith('pages.delete', { id: MADE });
  });

  it('closes on Escape without saving, back on its button', () => {
    const t = setUp();
    t.opener.click();
    t.key('Escape');
    expect(t.saveTo.isOpen).toBe(false);
    expect(document.activeElement).toBe(t.opener);
    expect(t.call).not.toHaveBeenCalled();
  });
});
