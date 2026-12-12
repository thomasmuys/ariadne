// @vitest-environment happy-dom
import type { AgentNote, HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createRunNotes, type RememberedEvent } from './run-notes.ts';

const RUN = '00000000-0000-4000-8000-00000000000a';
const NOTE = '00000000-0000-4000-8000-000000000001';

const event: RememberedEvent = {
  id: 7,
  runId: RUN,
  at: '2026-12-12T09:00:00.000Z',
  kind: 'remembered',
  noteId: NOTE,
  text: 'Tests need xvfb-run.',
};

const note = (fields: Partial<AgentNote> = {}): AgentNote => ({
  id: NOTE,
  projectId: '00000000-0000-4000-8000-0000000000aa',
  runId: RUN,
  text: 'Tests need xvfb-run.',
  state: 'kept',
  createdAt: event.at,
  ...fields,
});

function setup(stored: AgentNote[] = [note()]) {
  const listeners: ((event: HostEvent) => void)[] = [];
  const call = vi.fn(
    (
      method: string,
      params: Record<string, unknown>,
    ): Promise<AgentNote | AgentNote[]> => {
      switch (method) {
        case 'projects.runNotes':
          return Promise.resolve(stored);
        // Like the host, later loads answer with the change.
        case 'projects.removeNote':
          stored = [note({ state: 'removed' })];
          return Promise.resolve(stored[0]!);
        case 'projects.editNote':
          stored = [note({ text: String(params['text']) })];
          return Promise.resolve(stored[0]!);
        default:
          return Promise.reject(new Error(`unexpected ${method}`));
      }
    },
  );
  const errors: unknown[] = [];
  const notes = createRunNotes({
    api: {
      call,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.push(listener);
        return () => {};
      },
    } as never,
    onError: (error) => errors.push(error),
  });
  notes.open(RUN);
  const row = notes.row(event);
  document.body.replaceChildren(row);
  const tell = (data: AgentNote) => {
    for (const listener of listeners)
      listener({ type: 'event', event: 'projects.note', data });
  };
  const named = (name: string) =>
    [...row.querySelectorAll('button')].find((b) => b.textContent === name);
  return { notes, row, call, tell, named, errors };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('notes a run saved, in its timeline', () => {
  it('shows a note as Remembered with Edit and Undo, and Undo takes it off', async () => {
    const { row, call, named } = setup();
    await settle();
    expect(row.querySelector('.run-who')?.textContent).toBe('Remembered');
    expect(row.querySelector('p')?.textContent).toBe('Tests need xvfb-run.');
    named('Undo')!.focus();
    named('Undo')!.click();
    await settle();
    expect(call).toHaveBeenCalledWith('projects.removeNote', { id: NOTE });
    expect(row.querySelector('.run-who')?.textContent).toBe(
      'Removed from memory',
    );
    expect(named('Undo')).toBeUndefined();
    expect(row.classList.contains('run-remembered-removed')).toBe(true);
    // The button went: the row keeps the keyboard.
    expect(document.activeElement).toBe(row);
  });

  it('keeps an Undo made while the run’s notes still load', async () => {
    let answer: (notes: AgentNote[]) => void = () => {};
    const { notes, row, call, named } = setup();
    call.mockImplementation((method: string) =>
      method === 'projects.runNotes'
        ? new Promise<AgentNote[]>((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(note({ state: 'removed' })),
    );
    notes.open(RUN);
    const late = answer;
    named('Undo')!.click();
    await settle();
    late([note()]);
    await settle();
    expect(row.querySelector('.run-who')?.textContent).toBe(
      'Removed from memory',
    );
  });

  it('shows a note already undone as removed after a relaunch', async () => {
    const { row } = setup([note({ state: 'removed' })]);
    await settle();
    expect(row.querySelector('.run-who')?.textContent).toBe(
      'Removed from memory',
    );
  });

  it('edits a note in place: Esc keeps it, Enter saves it', async () => {
    const { row, call, named, tell } = setup();
    await settle();
    named('Edit')!.click();
    const field = () => row.querySelector('input')!;
    expect(field().value).toBe('Tests need xvfb-run.');
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(row.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(named('Edit'));

    named('Edit')!.click();
    field().value = 'Tests need xvfb-run on Linux.';
    field().dispatchEvent(new Event('input'));
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(call).toHaveBeenCalledWith('projects.editNote', {
      id: NOTE,
      text: 'Tests need xvfb-run on Linux.',
    });
    expect(row.querySelector('p')?.textContent).toBe(
      'Tests need xvfb-run on Linux.',
    );
    expect(document.activeElement).toBe(named('Edit'));
    // The host's event for the same edit, arriving after, keeps the focus.
    tell(note({ text: 'Tests need xvfb-run on Linux.' }));
    expect(document.activeElement).toBe(named('Edit'));
  });

  it('follows a change made in another window, but not while the user edits', async () => {
    const { row, tell, named } = setup();
    await settle();
    tell(note({ text: 'Changed elsewhere.' }));
    expect(row.querySelector('p')?.textContent).toBe('Changed elsewhere.');

    named('Edit')!.click();
    const field = row.querySelector('input')!;
    field.value = 'Mine';
    field.dispatchEvent(new Event('input'));
    tell(note({ text: 'Changed again.' }));
    expect(row.querySelector('input')).toBe(field);
    expect(field.value).toBe('Mine');
    // Another run's notes leave it alone.
    tell(note({ runId: '00000000-0000-4000-8000-00000000000b', text: 'No' }));
    expect(row.querySelector('input')).toBe(field);
  });

  it('keeps the edit open and says why when saving fails', async () => {
    const { row, call, named, errors } = setup();
    await settle();
    call.mockImplementation((method: string) =>
      method === 'projects.editNote'
        ? Promise.reject(new Error('This note was changed on the page.'))
        : Promise.resolve<AgentNote[]>([]),
    );
    named('Edit')!.click();
    const field = row.querySelector('input')!;
    field.value = 'New words';
    field.dispatchEvent(new Event('input'));
    named('Save')!.click();
    await settle();
    expect(errors).toHaveLength(1);
    expect(row.querySelector('input')?.value).toBe('New words');
  });
});
