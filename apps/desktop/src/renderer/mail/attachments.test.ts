// @vitest-environment happy-dom
import type { MailMessage } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClipTarget } from '../browser/clip-targets.ts';
import {
  createAttachmentList,
  sizeText,
  type AttachmentActions,
} from './attachments.ts';

const message = (
  attachments: MailMessage['attachments'],
  truncated = false,
): MailMessage => ({
  id: 4,
  from: { name: 'Ann Lee', address: 'ann@example.com' },
  subject: 'Report',
  date: '2026-12-07T09:00:00.000Z',
  seen: true,
  triage: null,
  summary: null,
  replied: false,
  messageId: null,
  to: '',
  text: 'See attached.',
  html: null,
  remoteImages: false,
  truncated,
  attachments,
  reply: {
    to: { name: 'Ann Lee', address: 'ann@example.com' },
    subject: 'Re: Report',
    draft: null,
    sentAt: null,
  },
});

const PAGES: ClipTarget[] = [
  { kind: 'page', id: 'p1', title: 'Reports' },
  { kind: 'page', id: 'p2', title: 'Q4 plan' },
];

const flush = () => new Promise((resolve) => setTimeout(resolve));

function setUp(attachments: MailMessage['attachments'], truncated = false) {
  const actions = {
    openAttachment: vi.fn(() => Promise.resolve()),
    saveAttachment: vi.fn(() => Promise.resolve(true)),
    pageTargets: vi.fn((query: string) =>
      query
        ? [
            ...PAGES.filter((page) => page.title.includes(query)),
            { kind: 'new' as const, title: query },
          ]
        : PAGES,
    ),
    attachToPage: vi.fn((_attachment: unknown, target: ClipTarget) =>
      Promise.resolve(target.kind === 'page' ? target.id : 'made'),
    ),
    openPage: vi.fn(),
  } satisfies AttachmentActions;
  const element = createAttachmentList(
    message(attachments, truncated),
    actions,
  );
  if (element) document.body.replaceChildren(element);
  const buttonFor = (name: string) => {
    const found = [...document.querySelectorAll('button')].find(
      (each) => (each.getAttribute('aria-label') ?? each.textContent) === name,
    );
    if (!found) throw new Error(`No button ${name}`);
    return found;
  };
  const status = () =>
    document.querySelector('[role="status"]')?.textContent ?? '';
  return { actions, element, buttonFor, status };
}

afterEach(() => document.body.replaceChildren());

describe('createAttachmentList', () => {
  it('shows nothing for a message without attachments', () => {
    expect(setUp([]).element).toBeUndefined();
  });

  it('lists each attachment with its size and three actions', () => {
    setUp([
      { name: 'Report.pdf', size: 120_000 },
      { name: 'notes.txt', size: 12 },
    ]);
    const rows = [...document.querySelectorAll('.mail-attachment')];
    expect(rows.map((row) => row.textContent)).toEqual([
      'Report.pdf117 KBOpenSave…Add to page…',
      'notes.txt12 BOpenSave…Add to page…',
    ]);
    expect(document.querySelector('ul')?.getAttribute('aria-label')).toBe(
      'Attachments',
    );
  });

  it('opens and saves an attachment by its place in the message', async () => {
    const { actions, buttonFor, status } = setUp([
      { name: 'a.pdf', size: 10 },
      { name: 'b.pdf', size: 10 },
    ]);
    buttonFor('Open b.pdf').click();
    expect(actions.openAttachment).toHaveBeenCalledWith({
      id: 4,
      index: 1,
      name: 'b.pdf',
    });
    await flush();
    buttonFor('Save b.pdf').click();
    await flush();
    expect(actions.saveAttachment).toHaveBeenCalledWith({
      id: 4,
      index: 1,
      name: 'b.pdf',
    });
    expect(status()).toBe('Saved b.pdf.');
  });

  it('ignores a second press while the first is on its way, and says why one failed', async () => {
    const { actions, buttonFor, status } = setUp([{ name: 'a.pdf', size: 10 }]);
    let fail: (error: Error) => void = () => undefined;
    actions.openAttachment.mockImplementation(
      () => new Promise((_resolve, reject) => (fail = reject)),
    );
    const open = buttonFor('Open a.pdf');
    open.click();
    open.click();
    expect(actions.openAttachment).toHaveBeenCalledTimes(1);
    expect(open.getAttribute('aria-disabled')).toBe('true');
    fail(new Error('That message is no longer in the inbox.'));
    await flush();
    expect(status()).toBe('That message is no longer in the inbox.');
    expect(open.hasAttribute('aria-disabled')).toBe(false);
  });

  it('keeps attachments too large to fetch listed, but says why they do nothing', () => {
    const { actions, buttonFor } = setUp([
      { name: 'huge.zip', size: 40 * 1024 * 1024 },
    ]);
    const open = buttonFor('Open huge.zip');
    expect(open.getAttribute('aria-disabled')).toBe('true');
    expect(open.title).toContain('25.0 MB');
    expect(document.querySelector('.mail-attachment-size')?.textContent).toBe(
      '40.0 MB, too large',
    );
    open.click();
    expect(actions.openAttachment).not.toHaveBeenCalled();
  });

  it('says the list may be short when the message was too large to read in full', () => {
    setUp([{ name: 'a.pdf', size: 10 }], true);
    expect(document.querySelector('.mail-note')?.textContent).toContain(
      'More files may be attached',
    );
  });

  it('adds an attachment to the page chosen with the keyboard, then offers to open it', async () => {
    const { actions, buttonFor, status } = setUp([{ name: 'a.pdf', size: 10 }]);
    const add = buttonFor('Add to page a.pdf');
    add.click();
    const find = document.querySelector<HTMLInputElement>('input')!;
    expect(document.activeElement).toBe(find);
    expect(document.querySelector('label')?.textContent).toBe('Add a.pdf to');
    find.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    find.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    expect(actions.attachToPage).toHaveBeenCalledWith(
      { id: 4, index: 0, name: 'a.pdf' },
      PAGES[1],
    );
    // The finder goes away, and the keyboard goes back to the button.
    expect(
      document.querySelector('.mail-attach-to')?.hasAttribute('hidden'),
    ).toBe(true);
    expect(document.activeElement).toBe(add);
    await flush();
    expect(status()).toBe('Added a.pdf to “Q4 plan”. Open page');
    buttonFor('Open page').click();
    expect(actions.openPage).toHaveBeenCalledWith('p2');
  });

  it('makes a new page from the typed name when no page has it', () => {
    const { actions, buttonFor } = setUp([{ name: 'a.pdf', size: 10 }]);
    buttonFor('Add to page a.pdf').click();
    const find = document.querySelector<HTMLInputElement>('input')!;
    find.value = 'Invoices';
    find.dispatchEvent(new Event('input'));
    expect(
      [...document.querySelectorAll('[role="option"]')].map(
        (option) => option.textContent,
      ),
    ).toEqual(['New page “Invoices”']);
    find.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    expect(actions.attachToPage).toHaveBeenCalledWith(
      { id: 4, index: 0, name: 'a.pdf' },
      { kind: 'new', title: 'Invoices' },
    );
  });

  it('puts the finder away on Escape without adding anything', () => {
    const { actions, buttonFor } = setUp([{ name: 'a.pdf', size: 10 }]);
    const add = buttonFor('Add to page a.pdf');
    add.click();
    document
      .querySelector('input')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    expect(actions.attachToPage).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(add);
  });
});

describe('sizeText', () => {
  it('reads like people write sizes', () => {
    expect(sizeText(900)).toBe('900 B');
    expect(sizeText(2048)).toBe('2 KB');
    expect(sizeText(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
