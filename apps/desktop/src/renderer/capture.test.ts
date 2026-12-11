// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCapture } from './capture.ts';

const CAVE = { id: 'p-cave', name: 'Cave Game', archivedAt: null };

function setup(fail?: Error) {
  document.body.innerHTML = '<main id="root"></main>';
  const calls: { method: string; params: unknown }[] = [];
  let release: () => void = () => {};
  let slow = false;
  const api = {
    call: vi.fn(async (method: string, params?: unknown) => {
      if (method === 'projects.list') return [CAVE] as never;
      calls.push({ method, params });
      if (slow) await new Promise<void>((resolve) => (release = resolve));
      if (fail) throw fail;
      return {} as never;
    }),
    closeCapture: vi.fn(),
  };
  const capture = createCapture(document.getElementById('root')!, api as never);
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
      { method: 'inbox.add', params: { text: 'Buy milk' } },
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
      'Tab makes it a task with its date, project or priority',
    );
    await t.submit();
    expect(t.calls).toEqual([
      { method: 'inbox.add', params: { text: 'Call Jonas tomorrow' } },
    ]);
  });
});

describe('quick capture focus', () => {
  it('puts the cursor after kept text instead of selecting it', () => {
    document.body.innerHTML = '<main id="root"></main>';
    const capture = createCapture(document.getElementById('root')!, {
      call: vi.fn(),
      closeCapture: vi.fn(),
    } as never);
    const input = document.querySelector<HTMLInputElement>('.capture-text')!;
    input.value = 'Half a thought';
    capture.focus();
    expect(input.selectionStart).toBe(14);
    expect(input.selectionEnd).toBe(14);
  });
});
