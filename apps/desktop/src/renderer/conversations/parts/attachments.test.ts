// @vitest-environment happy-dom
import type {
  AttachmentInput,
  ConversationAttachment,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assistantValue } from '../state/assistant-choice.ts';
import { createComposer } from './composer.ts';
import { mentionAt } from './mention-menu.ts';
import { sentAttachments } from './sent-attachments.ts';

const FILE_ID = '0b9c1f9e-8d7a-4c6b-9a5e-4f3d2c1b0a99';
const PAGE_ID = '5d1c3a2b-7e6f-4a8b-9c0d-1e2f3a4b5c6d';
const PROJECT_ID = '2c4e6a8b-1d3f-4a5b-8c7d-9e0f1a2b3c4d';
const SHARED = '/docs/Ariadne/Game';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A host that stores every file under FILE_ID and finds one page. */
function fakeHost({ holdUploads = false } = {}) {
  let release: () => void = () => {};
  const uploaded = new Promise<void>((resolve) => (release = resolve));
  const call = vi.fn<(method: string, params?: unknown) => Promise<unknown>>(
    async (method, params) => {
      if (method === 'files.begin') return { upload: 'u1' };
      if (method === 'files.append') return null;
      if (method === 'files.finish') {
        if (holdUploads) await uploaded;
        return { id: FILE_ID, type: 'application/octet-stream', size: 5 };
      }
      if (method === 'pages.search')
        return (params as { query: string }).query.startsWith('road')
          ? [{ id: PAGE_ID, title: 'Roadmap', snippet: '' }]
          : [];
      if (method === 'tasks.search' || method === 'conversations.search')
        return [];
      if (method === 'projectFiles.search')
        return {
          files: [
            {
              name: 'brief.pdf',
              path: `${SHARED}/designs/brief.pdf`,
              folder: SHARED,
              within: 'designs/brief.pdf',
            },
            {
              name: 'tool.bin',
              path: `${SHARED}/tool.bin`,
              folder: SHARED,
              within: 'tool.bin',
            },
          ],
          truncated: false,
        };
      if (method === 'sharedFiles.attach') {
        const { path } = params as { path: string };
        if (path.endsWith('.bin'))
          throw new Error(
            "bad_request: tool.bin can't be read. Attach pictures, PDFs or text files.",
          );
        return { id: FILE_ID, name: 'brief.pdf', type: 'pdf', size: 900 };
      }
      throw new Error(`unexpected ${method}`);
    },
  );
  return { api: { call: call as never }, call, release };
}

function setUp(host = fakeHost(), projectId?: string) {
  const send = vi.fn<
    (
      text: string,
      ai: unknown,
      attachments: AttachmentInput[],
    ) => Promise<boolean>
  >(() => Promise.resolve(true));
  const composer = createComposer({
    api: host.api,
    send,
    stop: () => {},
    open: () => {},
    undo: () => {},
    undoing: new Set(),
    label: 'Ask',
    openConnection: () => {},
    project: () =>
      projectId === undefined ? undefined : { id: projectId, identityId: null },
  });
  composer.render({ answering: false, connected: true });
  document.body.replaceChildren(composer.element);
  const { input } = composer;
  const sendButton = composer.element.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;
  const chips = () =>
    [...composer.element.querySelectorAll<HTMLElement>('.chat-attachment')].map(
      (chip) => chip.textContent,
    );
  const drop = (...files: File[]) => {
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(event, {
      dataTransfer: { types: ['Files'], files },
    });
    composer.element.dispatchEvent(event);
  };
  const press = (key: string, init: KeyboardEventInit = {}) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key, cancelable: true, ...init }),
    );
  return { composer, input, send, sendButton, chips, drop, press, host };
}

afterEach(() => document.body.replaceChildren());

describe('mentionAt', () => {
  it('finds the @words the caret is in', () => {
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('look at @road map', 17)).toEqual({
      start: 8,
      query: 'road map',
    });
  });

  it('ignores an @ inside a word, on an earlier line or before a space', () => {
    expect(mentionAt('me@example.com', 14)).toBeUndefined();
    expect(mentionAt('@a\nb', 4)).toBeUndefined();
    expect(mentionAt('@ x', 3)).toBeUndefined();
  });
});

describe('attaching to a question', () => {
  it('uploads a dropped file, waits for it, and sends it along', async () => {
    const host = fakeHost({ holdUploads: true });
    const { input, send, sendButton, chips, drop } = setUp(host);
    drop(new File(['notes'], 'notes.md', { type: 'text/markdown' }));
    await flush();
    expect(chips()).toEqual(['Textnotes.mdUploading…']);
    expect(sendButton.textContent).toBe('Uploading…');
    expect(sendButton.disabled).toBe(true);

    host.release();
    await flush();
    expect(chips()).toEqual(['Textnotes.md']);
    expect(sendButton.disabled).toBe(false);
    input.value = 'Sum it up';
    sendButton.click();
    await flush();
    expect(send).toHaveBeenCalledWith(
      'Sum it up',
      undefined,
      [{ kind: 'file', id: FILE_ID, name: 'notes.md' }],
      undefined,
    );
    expect(chips()).toEqual([]);
  });

  it('refuses a file it cannot read on its chip, and never sends it', async () => {
    const { input, send, sendButton, chips, drop, host } = setUp();
    drop(new File([new Uint8Array([0, 1])], 'tool.exe', { type: '' }));
    await flush();
    expect(chips()[0]).toContain(
      'The assistant reads pictures, PDFs and text files.',
    );
    expect(host.call).not.toHaveBeenCalledWith(
      'files.begin',
      expect.anything(),
    );
    input.value = 'Run it';
    sendButton.click();
    await flush();
    expect(send.mock.calls[0]?.[2]).toEqual([]);
  });

  it('removes a chip with its ×, puts it back with Undo, and keeps focus in place', async () => {
    const { composer, input, chips, drop } = setUp();
    drop(
      new File(['a'], 'a.txt', { type: 'text/plain' }),
      new File(['b'], 'b.txt', { type: 'text/plain' }),
    );
    await flush();
    const remove = composer.element.querySelector<HTMLButtonElement>(
      '[aria-label="Remove a.txt"]',
    )!;
    remove.focus();
    remove.click();
    expect(chips()).toEqual(['Textb.txt']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Remove b.txt',
    );
    const status = composer.element.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('Removed a.txt.');
    status.querySelector('button')!.click();
    expect(chips()).toEqual(['Texta.txt', 'Textb.txt']);
    expect(document.activeElement).toBe(input);
  });

  it('edits a question with what it carried, and puts the draft back after', async () => {
    const { composer, input, send, sendButton, chips } = setUp();
    input.value = 'Half a thought';
    composer.edit({
      id: 5,
      role: 'user',
      text: 'Compare these',
      reads: [],
      changes: [],
      memory: [],
      error: null,
      ai: null,
      hidden: false,
      told: null,
      at: '2026-12-10T09:00:00.000Z',
      attachments: [
        { kind: 'page', id: PAGE_ID, title: 'Roadmap' },
        {
          kind: 'file',
          id: FILE_ID,
          name: 'notes.md',
          type: 'text',
          size: 5,
          leftOut: false,
        },
      ],
    });
    expect(input.value).toBe('Compare these');
    expect(chips()).toEqual([
      expect.stringContaining('Roadmap'),
      expect.stringContaining('notes.md'),
    ]);
    sendButton.click();
    await flush();
    expect(send).toHaveBeenCalledWith(
      'Compare these',
      undefined,
      [
        { kind: 'page', id: PAGE_ID },
        { kind: 'file', id: FILE_ID, name: 'notes.md' },
      ],
      5,
    );
    expect(input.value).toBe('Half a thought');
    expect(chips()).toEqual([]);
    expect(composer.editing).toBeUndefined();
  });

  it('removes the last chip with Backspace in an empty box', async () => {
    const { press, chips, drop } = setUp();
    drop(new File(['a'], 'a.txt', { type: 'text/plain' }));
    await flush();
    press('Backspace');
    expect(chips()).toEqual([]);
  });

  it('says a picture is left out for a model that cannot see it', async () => {
    const { composer, chips, drop } = setUp();
    drop(new File([new Uint8Array([0x89])], 'shot.png', { type: 'image/png' }));
    await flush();
    expect(chips()[0]).not.toContain('Left out');
    composer.useChoice({ provider: 'local', model: 'llama' });
    expect(
      (
        composer.element.querySelector('.chat-model') as HTMLElement & {
          value: string;
        }
      ).value,
    ).toBe(assistantValue({ provider: 'local', model: 'llama' }));
    expect(chips()[0]).toContain("Left out: this model can't see pictures");
  });

  it('attaches pasted pictures, but pastes text as text', async () => {
    const { input, chips } = setUp();
    const paste = (text: string, files: File[]) => {
      const event = new Event('paste', { cancelable: true });
      Object.assign(event, {
        clipboardData: { getData: () => text, files },
      });
      input.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const picture = new File([new Uint8Array([1])], '', { type: 'image/png' });
    expect(paste('A table', [picture])).toBe(false);
    expect(paste('', [picture])).toBe(true);
    await flush();
    expect(chips()[0]).toContain('Pasted picture');
  });

  it('attaches a page picked with @, taking the @words out of the box', async () => {
    const { input, press, chips, send, sendButton } = setUp();
    input.value = 'Compare @road';
    input.setSelectionRange(13, 13);
    input.dispatchEvent(new Event('input'));
    // Enter before the search answers picks from its answer.
    press('Enter');
    await flush();
    await flush();
    expect(chips()).toEqual(['PageRoadmap']);
    expect(input.value).toBe('Compare ');
    input.value = 'Compare these';
    sendButton.click();
    await flush();
    expect(send.mock.calls[0]?.[2]).toEqual([{ kind: 'page', id: PAGE_ID }]);
  });

  it('attaches a file of the project’s shared folder picked with @', async () => {
    const { input, press, chips, send, sendButton, host } = setUp(
      fakeHost(),
      PROJECT_ID,
    );
    input.value = '@bri';
    input.setSelectionRange(4, 4);
    input.dispatchEvent(new Event('input'));
    await flush();
    await flush();
    const rows = [
      ...document.querySelectorAll<HTMLElement>('.chat-mention-menu li'),
    ].map((row) => row.textContent);
    expect(rows).toEqual(['Filedesigns/brief.pdf', 'Filetool.bin']);
    press('Enter');
    await flush();
    await flush();
    expect(host.call).toHaveBeenCalledWith('projectFiles.search', {
      projectId: PROJECT_ID,
      query: 'bri',
      sharedOnly: true,
    });
    expect(host.call).toHaveBeenCalledWith('sharedFiles.attach', {
      projectId: PROJECT_ID,
      path: `${SHARED}/designs/brief.pdf`,
    });
    expect(chips()).toEqual(['PDFbrief.pdf']);
    input.value = 'Summarise this';
    sendButton.click();
    await flush();
    expect(send.mock.calls[0]?.[2]).toEqual([
      { kind: 'file', id: FILE_ID, name: 'brief.pdf' },
    ]);
  });

  it('says on its chip why a shared file can’t go along', async () => {
    const { input, press, chips } = setUp(fakeHost(), PROJECT_ID);
    input.value = '@too';
    input.setSelectionRange(4, 4);
    input.dispatchEvent(new Event('input'));
    await flush();
    press('ArrowDown');
    press('Enter');
    await flush();
    await flush();
    expect(chips()).toEqual([
      "Filetool.bintool.bin can't be read. Attach pictures, PDFs or text files.",
    ]);
    // Picked again, the new try takes the refused chip's place.
    input.value = '@too';
    input.setSelectionRange(4, 4);
    input.dispatchEvent(new Event('input'));
    await flush();
    press('ArrowDown');
    press('Enter');
    await flush();
    await flush();
    expect(chips()).toHaveLength(1);
  });

  it('offers no shared files in a chat outside a project', async () => {
    const { input, host } = setUp();
    input.value = '@bri';
    input.setSelectionRange(4, 4);
    input.dispatchEvent(new Event('input'));
    await flush();
    await flush();
    expect(host.call).not.toHaveBeenCalledWith(
      'projectFiles.search',
      expect.anything(),
    );
  });

  it('sends prose after an @ as typed when nothing matches it', async () => {
    const { input, press, chips, send } = setUp();
    input.value = 'ping @sam about';
    input.setSelectionRange(15, 15);
    input.dispatchEvent(new Event('input'));
    await flush();
    await flush();
    expect(
      document.querySelector<HTMLElement>('.chat-mention-menu')?.hidden,
    ).toBe(true);
    press('Enter');
    await flush();
    expect(chips()).toEqual([]);
    expect(send.mock.calls[0]?.[0]).toBe('ping @sam about');
  });

  it('lets Enter send while a search for words with a space is on its way', async () => {
    const { input, press, send } = setUp();
    input.value = 'ping @sam a';
    input.setSelectionRange(11, 11);
    input.dispatchEvent(new Event('input'));
    press('Enter');
    await flush();
    expect(send.mock.calls[0]?.[0]).toBe('ping @sam a');
  });
});

describe('sentAttachments', () => {
  it('opens files with their app and items as links, and says what was left out', () => {
    const openFile = vi.fn();
    const open = vi.fn();
    const attachments: ConversationAttachment[] = [
      {
        kind: 'file',
        id: FILE_ID,
        name: 'shot.png',
        type: 'picture',
        size: 10,
        leftOut: true,
      },
      { kind: 'page', id: PAGE_ID, title: 'Roadmap' },
    ];
    const [list] = sentAttachments(attachments, { open, openFile });
    document.body.append(list!);
    list!.querySelector<HTMLButtonElement>('button')!.click();
    expect(openFile).toHaveBeenCalledWith(attachments[0]);
    expect(list!.textContent).toContain(
      "Left out: the model can't see pictures",
    );
    list!
      .querySelector('a')!
      .dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      );
    expect(open).toHaveBeenCalledWith({ kind: 'page', id: PAGE_ID });
  });
});
