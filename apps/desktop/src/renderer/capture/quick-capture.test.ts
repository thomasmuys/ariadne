// @vitest-environment happy-dom
import type { OfferedWebPage } from '../../capture-web-page.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCapture } from './quick-capture.ts';

// happy-dom can't decode pictures.
vi.mock('../images.ts', () => ({
  prepareImage: () =>
    Promise.resolve({ type: 'image/png', bytes: new Uint8Array([1]) }),
}));

const PICTURE = '0f8e6a3c-55b1-4b8e-9d55-8f4b8cf1a001';

const CAVE = { id: 'p-cave', name: 'Cave Game', archivedAt: null };

const PAGES = [
  {
    id: 'p-plan',
    title: 'Launch plan',
    isTemplate: false,
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'p-notes',
    title: 'Notes',
    isTemplate: false,
    updatedAt: '2026-12-02T00:00:00Z',
  },
];

function setup(fail?: Error, webPage: OfferedWebPage | null = null) {
  document.body.innerHTML = '<main id="root"></main>';
  const calls: { method: string; params: unknown }[] = [];
  let release: () => void = () => {};
  let slow = false;
  const api = {
    call: vi.fn(async (method: string, params?: unknown) => {
      if (method === 'projects.list') return [CAVE] as never;
      if (method === 'pages.list') return PAGES as never;
      calls.push({ method, params });
      if (slow) await new Promise<void>((resolve) => (release = resolve));
      if (fail) throw fail;
      if (method === 'files.upload') return { id: PICTURE } as never;
      return { pageId: 'p-inbox', title: 'Inbox' } as never;
    }),
    closeCapture: vi.fn(),
    captureWebPage: vi.fn(() => Promise.resolve(webPage)),
  };
  const storage = new Map<string, string>();
  const capture = createCapture(
    document.getElementById('root')!,
    api as never,
    {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
      removeItem: (key) => void storage.delete(key),
    },
  );
  const input = document.querySelector<HTMLInputElement>('.capture-text')!;
  const kind = document.querySelector<HTMLButtonElement>('.capture-kind')!;
  const error = document.querySelector<HTMLElement>('.capture-error')!;
  const form = document.querySelector('form')!;
  const type = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
  };
  const key = (name: string) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  const submit = async () => {
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(input.readOnly).toBe(false));
  };
  const hint = document.querySelector<HTMLElement>('.capture-hint')!;
  const chips = () =>
    [...document.querySelectorAll<HTMLButtonElement>('.task-word-chip')].map(
      (chip) => chip.textContent,
    );
  return {
    api,
    calls,
    hint,
    chips,
    capture,
    input,
    kind,
    error,
    form,
    type,
    key,
    submit,
    storage,
    hold: () => (slow = true),
    release: () => release(),
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('quick capture', () => {
  it('saves a line to the Inbox on Enter and closes', async () => {
    const t = setup();
    t.type('  Buy milk ');
    await t.submit();
    expect(t.calls).toEqual([
      {
        method: 'capture.note',
        params: { text: 'Buy milk', target: { kind: 'inbox' }, pictures: [] },
      },
    ]);
    expect(t.api.closeCapture).toHaveBeenCalledOnce();
    expect(t.input.value).toBe('');
  });

  it('makes a task after Tab, then starts as a note again', async () => {
    const t = setup();
    expect(t.kind.textContent).toBe('Note');
    t.key('Tab');
    expect(t.kind.textContent).toBe('Task');
    expect(t.capture.kind).toBe('task');
    t.type('Call the bank');
    await t.submit();
    expect(t.calls).toEqual([
      { method: 'tasks.create', params: { title: 'Call the bank' } },
    ]);
    expect(t.capture.kind).toBe('note');
  });

  it('switches back with a second Tab and with the label button', () => {
    const t = setup();
    t.key('Tab');
    t.key('Tab');
    expect(t.capture.kind).toBe('note');
    t.kind.click();
    expect(t.capture.kind).toBe('task');
  });

  it('ignores an empty line', async () => {
    const t = setup();
    t.type('   ');
    t.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    expect(t.calls).toEqual([]);
    expect(t.api.closeCapture).not.toHaveBeenCalled();
  });

  it('keeps the text and stays open when saving fails', async () => {
    const t = setup(
      new Error(
        "Error invoking remote method 'ariadne:rpc': Error: Host is not connected",
      ),
    );
    t.type('Important');
    await t.submit();
    expect(t.input.value).toBe('Important');
    expect(t.error.hidden).toBe(false);
    expect(t.error.textContent).toBe('Not saved: Host is not connected');
    expect(t.api.closeCapture).not.toHaveBeenCalled();
  });

  it('refuses a task title longer than tasks allow', async () => {
    const t = setup();
    t.key('Tab');
    t.type('x'.repeat(501));
    await t.submit();
    expect(t.calls).toEqual([]);
    expect(t.error.textContent).toContain('500');
  });

  it('saves once when Enter is pressed twice', async () => {
    const t = setup();
    t.hold();
    t.type('Once');
    t.form.dispatchEvent(new Event('submit', { cancelable: true }));
    t.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    t.form.dispatchEvent(new Event('submit', { cancelable: true }));
    t.release();
    await vi.waitFor(() => expect(t.api.closeCapture).toHaveBeenCalled());
    expect(t.calls).toHaveLength(1);
  });

  it('closes and forgets the text on Escape', () => {
    const t = setup();
    t.key('Tab');
    t.type('Never mind');
    t.key('Escape');
    expect(t.api.closeCapture).toHaveBeenCalledOnce();
    expect(t.input.value).toBe('');
    expect(t.capture.kind).toBe('note');
  });
});

describe('quick capture task words', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Thursday 10 December 2026, 10:00, with projects loaded. */
  async function setupWords() {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 10, 10, 0));
    const t = setup();
    t.capture.focus();
    await vi.waitFor(() =>
      expect(t.api.call).toHaveBeenCalledWith('projects.list'),
    );
    await Promise.resolve();
    return t;
  }

  it('saves a task with the due date, project and priority its words set', async () => {
    const t = await setupWords();
    t.key('Tab');
    t.type('Call Jonas tomorrow #Cave Game !high');
    expect(t.chips()).toEqual(['Due tomorrow', 'Cave Game', 'High priority']);
    await t.submit();
    expect(t.calls).toEqual([
      {
        method: 'tasks.create',
        params: {
          title: 'Call Jonas',
          dueDate: '2026-12-11',
          projectId: 'p-cave',
          priority: 'high',
        },
      },
    ]);
    expect(t.chips()).toEqual([]);
  });

  it('keeps the words of a chip taken off in the title', async () => {
    const t = await setupWords();
    t.key('Tab');
    t.type('Call Jonas tomorrow !high');
    document.querySelector<HTMLButtonElement>('[data-kind="due"]')!.click();
    expect(t.chips()).toEqual(['High priority']);
    expect(document.activeElement).toBe(t.input);
    await t.submit();
    expect(t.calls).toEqual([
      {
        method: 'tasks.create',
        params: { title: 'Call Jonas tomorrow', priority: 'high' },
      },
    ]);
  });

  it('reaches the chips with Shift+Tab, and goes back with Escape', async () => {
    const t = await setupWords();
    t.key('Tab');
    t.type('Call Jonas tomorrow');
    t.input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(t.capture.kind).toBe('task');
    const chip = document.activeElement as HTMLElement;
    expect(chip.dataset.kind).toBe('due');
    chip.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(t.input);
    expect(t.api.closeCapture).not.toHaveBeenCalled();
  });

  it('saves a note as typed, and says Tab would make it a task', async () => {
    const t = await setupWords();
    expect(t.hint.textContent).toContain('Enter saves');
    t.type('Call Jonas tomorrow');
    expect(t.chips()).toEqual([]);
    expect(t.hint.textContent).toBe(
      'Tab makes it a task with its date or priority',
    );
    await t.submit();
    expect(t.calls).toEqual([
      {
        method: 'capture.note',
        params: {
          text: 'Call Jonas tomorrow',
          target: { kind: 'inbox' },
          pictures: [],
        },
      },
    ]);
  });
});

describe('quick capture focus', () => {
  it('puts the cursor after kept text instead of selecting it', () => {
    document.body.innerHTML = '<main id="root"></main>';
    const capture = createCapture(document.getElementById('root')!, {
      call: vi.fn(() => Promise.resolve([])),
      closeCapture: vi.fn(),
      captureWebPage: () => Promise.resolve(null),
    } as never);
    const input = document.querySelector<HTMLInputElement>('.capture-text')!;
    input.value = 'Half a thought';
    capture.focus();
    expect(input.selectionStart).toBe(14);
    expect(input.selectionEnd).toBe(14);
  });
});

describe('quick capture pictures that fail', () => {
  it('keeps the note when a picture could not be stored', async () => {
    const t = setup();
    t.api.call.mockImplementation(async (method: string) => {
      if (method === 'files.upload') throw new Error('Disk full');
      if (method === 'projects.list' || method === 'pages.list')
        return [] as never;
      t.calls.push({ method, params: undefined });
      return {} as never;
    });
    const file = new File([new Uint8Array([1])], 'a.png', {
      type: 'image/png',
    });
    const paste = new Event('paste', { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', {
      value: { files: [file], getData: () => '' },
    });
    t.type('Whiteboard');
    t.input.dispatchEvent(paste);
    await t.submit();
    expect(t.calls).toEqual([]);
    expect(t.error.textContent).toContain('A picture was not added');
    expect(t.input.value).toBe('Whiteboard');
    expect(t.api.closeCapture).not.toHaveBeenCalled();
  });
});

describe('quick capture targets', () => {
  async function shown(webPage: OfferedWebPage | null = null) {
    const t = setup(undefined, webPage);
    t.capture.focus();
    await vi.waitFor(() =>
      expect(t.api.call).toHaveBeenCalledWith('projects.list'),
    );
    return t;
  }
  const picker = () => document.querySelector<HTMLElement>('.capture-picker')!;
  const rows = () =>
    [...picker().querySelectorAll('[role="option"]')].map((r) => r.textContent);
  const typeAtEnd = (t: Awaited<ReturnType<typeof shown>>, text: string) => {
    t.type(text);
    t.input.setSelectionRange(text.length, text.length);
    t.input.dispatchEvent(new Event('input'));
  };

  it('picks a page with >, sends the note there and offers it next time', async () => {
    const t = await shown();
    typeAtEnd(t, 'Ship on Friday >lau');
    await vi.waitFor(() => expect(rows()).toEqual(['Launch plan']));
    t.key('Enter');
    expect(picker().hidden).toBe(true);
    expect(t.input.value).toBe('Ship on Friday');
    expect(t.input.placeholder).toBe('Add a note to “Launch plan”');
    await t.submit();
    expect(t.calls).toEqual([
      {
        method: 'capture.note',
        params: {
          text: 'Ship on Friday',
          target: { kind: 'page', pageId: 'p-plan' },
          pictures: [],
        },
      },
    ]);
    t.capture.focus();
    expect(t.input.placeholder).toBe('Add a note to “Launch plan”');
    // Its chip sends the next note to the Inbox again.
    document.querySelector<HTMLButtonElement>('.capture-chip')!.click();
    expect(t.input.placeholder).toBe('Add a note to Inbox');
    expect(document.activeElement).toBe(t.input);
  });

  it('closes the list on Escape without closing the window', async () => {
    const t = await shown();
    typeAtEnd(t, '>No');
    await vi.waitFor(() => expect(rows()).toEqual(['Notes']));
    t.key('Escape');
    expect(picker().hidden).toBe(true);
    expect(t.api.closeCapture).not.toHaveBeenCalled();
    expect(t.input.value).toBe('>No');
  });

  it('leaves a > before a space as text', async () => {
    const t = await shown();
    typeAtEnd(t, '5 > 3');
    expect(picker().hidden).toBe(true);
  });

  it('says when no page matches, and Enter then saves the text', async () => {
    const t = await shown();
    typeAtEnd(t, '>zebra');
    await vi.waitFor(() =>
      expect(picker().textContent).toBe('No page matches “zebra”.'),
    );
    await t.submit();
    expect(t.calls).toHaveLength(1);
  });

  it("sends a note naming a project with # to the project's Inbox", async () => {
    const t = await shown();
    typeAtEnd(t, 'Boss fight idea #Cave Game');
    expect(t.chips()).toEqual(['Cave Game']);
    await t.submit();
    expect(t.calls[0]!.params).toEqual({
      text: 'Boss fight idea',
      target: { kind: 'project', projectId: 'p-cave' },
      pictures: [],
    });
    expect(JSON.parse(t.storage.get('ariadne:capture-target')!)).toEqual({
      kind: 'project',
      id: 'p-cave',
      name: 'Cave Game',
    });
  });

  it('offers the web page in front, added with Ctrl+L', async () => {
    const page = {
      url: 'https://example.com/post',
      title: 'A post',
      selection: 'Key line',
    };
    const t = await shown(page);
    await vi.waitFor(() =>
      expect(document.querySelector('.capture-chip.offer')).not.toBeNull(),
    );
    expect(t.hint.textContent).toContain('Ctrl+L adds the page');
    t.input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'l',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.querySelector('.capture-chip.offer')).toBeNull();
    expect(document.body.textContent).not.toContain('Save as a page');
    expect(document.body.textContent).not.toContain('Only the first');
    // A note may be only the page.
    await t.submit();
    expect(t.calls[0]!.params).toEqual({
      text: '',
      target: { kind: 'inbox' },
      pictures: [],
      webPage: page,
    });
  });

  const cut = {
    title: 'A post',
    url: 'https://example.com/post',
    selection: 'First **two**',
    fullSelection: 'First two and the rest',
  };
  const pageButton = () =>
    [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Save as a page',
    );

  it('warns before saving and Enter still adds just the clip', async () => {
    const t = await shown(cut);
    document.querySelector<HTMLButtonElement>('.capture-chip.offer')!.click();
    expect(document.body.textContent).toContain('Only the first 2 words fit');
    expect(pageButton()).toBeDefined();
    expect(t.calls).toEqual([]);
    document.querySelector<HTMLButtonElement>('.capture-chip')!.click();
    expect(pageButton()).toBeUndefined();
    document.querySelector<HTMLButtonElement>('.capture-chip.offer')!.click();
    await t.submit();
    expect(t.calls[0]?.params).toEqual({
      text: '',
      pictures: [],
      target: { kind: 'inbox' },
      webPage: { title: cut.title, url: cut.url, selection: cut.selection },
    });
  });

  it('saves the whole selection once with the typed note, even when no block fit', async () => {
    const t = await shown({ ...cut, selection: '' });
    t.type('My note');
    document.querySelector<HTMLButtonElement>('.capture-chip.offer')!.click();
    expect(document.body.textContent).toContain(
      'None of the selected text fits',
    );
    t.hold();
    pageButton()!.click();
    t.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    expect(t.calls[0]).toEqual({
      method: 'capture.note',
      params: {
        text: 'My note',
        pictures: [],
        target: { kind: 'newPage', selection: cut.fullSelection },
        webPage: { title: cut.title, url: cut.url, selection: '' },
      },
    });
    t.release();
    await vi.waitFor(() => expect(t.api.closeCapture).toHaveBeenCalledOnce());
    expect(pageButton()).toBeUndefined();
  });

  it('keeps the selection and note for another try if creating the page fails', async () => {
    const t = setup(new Error('Host is not connected'), cut);
    t.capture.focus();
    await vi.waitFor(() =>
      expect(document.querySelector('.capture-chip.offer')).not.toBeNull(),
    );
    t.type('My note');
    document.querySelector<HTMLButtonElement>('.capture-chip.offer')!.click();
    pageButton()!.click();
    await vi.waitFor(() =>
      expect(t.error.textContent).toContain('Host is not connected'),
    );
    expect(t.input.value).toBe('My note');
    expect(pageButton()).toBeDefined();
    expect(t.api.closeCapture).not.toHaveBeenCalled();
  });

  it('warns without promising a whole page if even that would be cut', async () => {
    const t = await shown({ ...cut, fullSelection: null });
    document.querySelector<HTMLButtonElement>('.capture-chip.offer')!.click();
    expect(document.body.textContent).toContain('Select a smaller part');
    expect(pageButton()).toBeUndefined();
    expect(t.calls).toEqual([]);
  });

  it('turns a pasted picture into a stored picture on the note', async () => {
    const t = await shown();
    const file = new File([new Uint8Array([1, 2, 3])], 'shot.png', {
      type: 'image/png',
    });
    const paste = new Event('paste', { cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', {
      value: { files: [file], getData: () => '' },
    });
    t.key('Tab');
    t.input.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    // Pictures go with notes.
    expect(t.capture.kind).toBe('note');
    await vi.waitFor(() =>
      expect(document.querySelector('.capture-chip img')).not.toBeNull(),
    );
    await t.submit();
    expect(t.calls.at(-1)).toEqual({
      method: 'capture.note',
      params: { text: '', target: { kind: 'inbox' }, pictures: [PICTURE] },
    });
  });
});
