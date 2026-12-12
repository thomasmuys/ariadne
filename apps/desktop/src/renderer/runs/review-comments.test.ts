// @vitest-environment happy-dom
import type {
  AgentRun,
  HostEvent,
  Project,
  RunComment,
} from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import { createRunsView, RUN_KEY } from './runs-view.ts';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const RUN = '00000000-0000-4000-8000-0000000000a1';

const project = {
  id: PROJECT,
  name: 'Game',
  icon: null,
  folders: [{ path: '/work/game', missing: false }],
} as unknown as Project;

const DIFF = [
  'diff --git a/src/jump.ts b/src/jump.ts',
  '--- a/src/jump.ts',
  '+++ b/src/jump.ts',
  '@@ -1,3 +1,3 @@',
  ' const height = 2;',
  '-const sound = null;',
  "+const sound = 'boing';",
  ' export { sound };',
  'diff --git a/src/run.ts b/src/run.ts',
  '@@ -0,0 +1 @@',
  '+run();',
  '',
].join('\n');

const REVIEW = {
  summary: 'Added a jump sound.',
  files: [
    { path: 'src/jump.ts', added: 1, removed: 1 },
    { path: 'src/run.ts', added: 1, removed: 0 },
  ],
  diff: DIFF,
  truncated: false,
  tests: null,
};

const run: AgentRun = {
  id: RUN,
  projectId: PROJECT,
  taskId: null,
  folder: '/work/game',
  title: 'Make the player jump',
  model: null,
  harness: 'claude',
  connection: 'claude',
  identity: null,
  git: null,
  permissionMode: 'acceptEdits',
  where: 'computer',
  cloudUrl: null,
  status: 'done',
  sessionId: 's1',
  error: null,
  costUsd: null,
  pending: [],
  branch: 'ariadne/jump',
  review: 'pending',
  pullRequestUrl: null,
  pairedWith: null,
  told: null,
  toldDismissed: null,
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
  endedAt: '2026-12-09T10:00:00.000Z',
};

const flush = async () => {
  for (let i = 0; i < 3; i += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
};

let next = 0;
const commentId = () =>
  `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;

/** The runs view on a run to review, with a host that keeps comments. */
async function setup(stored: RunComment[] = []) {
  document.body.innerHTML = '<section id="runs" hidden></section>';
  localStorage.clear();
  localStorage.setItem(RUN_KEY, RUN);
  const root = document.querySelector<HTMLElement>('#runs')!;
  const host = { comments: [...stored], run };
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const listeners = new Set<(event: HostEvent) => void>();
  const notices: { text: string; action?: NoticeAction }[] = [];
  const errors: unknown[] = [];
  const call = (method: string, params: Record<string, unknown> = {}) => {
    calls.push({ method, params });
    switch (method) {
      case 'runs.list':
        return [host.run];
      case 'runs.get':
        return { run: host.run, events: [], more: false, files: [] };
      case 'runs.workingCopies':
        return { copies: [], more: false, days: 0 };
      case 'runs.review':
        return REVIEW;
      case 'runComments.list':
        return host.comments.map((each) => ({ ...each }));
      case 'runComments.add': {
        const comment: RunComment = {
          id: commentId(),
          runId: RUN,
          path: params['path'] as string,
          from: params['from'] as RunComment['from'],
          to: params['to'] as RunComment['to'],
          quote: '',
          text: params['text'] as string,
          createdAt: `2026-12-09T10:00:0${next}.000Z`,
          sentAt: null,
        };
        host.comments.push(comment);
        return comment;
      }
      case 'runComments.edit': {
        const comment = host.comments.find((each) => each.id === params['id'])!;
        comment.text = params['text'] as string;
        return { ...comment };
      }
      case 'runComments.delete': {
        const gone = host.comments.find((each) => each.id === params['id'])!;
        host.comments = host.comments.filter((each) => each !== gone);
        return gone;
      }
      case 'runComments.send':
        host.run = { ...host.run, status: 'queued', review: null };
        return host.run;
      case 'runs.queueLimit':
        return { limit: 2 };
      case 'prompts.list':
        return [];
      case 'runs.models':
        return { models: [] };
      default:
        return null;
    }
  };
  const view = createRunsView({
    root,
    api: {
      call: vi.fn((method: string, params?: Record<string, unknown>) =>
        Promise.resolve(call(method, params)),
      ),
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      watchRuns: () => {},
      copyText: () => Promise.resolve(),
    } as never,
    projects: () => [project],
    selectedProject: () => PROJECT,
    editProjects: vi.fn(),
    openSettings: vi.fn(),
    onNotice: (text, action) =>
      notices.push(action ? { text, action } : { text }),
    onError: (error) => errors.push(error),
  });
  view.setConnected(true);
  await view.show();
  await flush();
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const all = (selector: string) => [
    ...root.querySelectorAll<HTMLElement>(selector),
  ];
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  const sent = (method: string) =>
    calls.filter((each) => each.method === method).map((each) => each.params);
  return { root, host, q, all, emit, sent, notices, errors };
}

type View = Awaited<ReturnType<typeof setup>>;

/** Presses the number of line `index` of file `file` in the diff. */
function pressLine(t: View, file: number, index: number, shiftKey = false) {
  const code = t.all('.run-diff')[file]!;
  const number = code.querySelector(
    `.diff-row[data-index="${index}"] .diff-num`,
  )!;
  number.dispatchEvent(
    new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey }),
  );
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
}

function key(target: Element, name: string, shiftKey = false) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }),
  );
}

async function write(t: View, text: string) {
  const input = t.q<HTMLTextAreaElement>('.diff-comment-input');
  input.value = text;
  key(input, 'Enter');
  input.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }),
  );
  await flush();
}

const draft = (fields: Partial<RunComment>): RunComment => ({
  id: commentId(),
  runId: RUN,
  path: 'src/jump.ts',
  from: { side: 'new', line: 2 },
  to: { side: 'new', line: 2 },
  quote: "+const sound = 'boing';",
  text: 'Quieter',
  createdAt: '2026-12-09T10:00:00.000Z',
  sentAt: null,
  ...fields,
});

describe('review comments', () => {
  beforeEach(() => {
    next = 100;
  });

  it('comments on a line from its number and lists it above the diff', async () => {
    const t = await setup();
    expect(t.q('.run-comments').textContent).toContain(
      'Press a line number in the changes below',
    );
    // Numbered before and after the change.
    const row = t.q('.diff-add');
    expect(row.querySelectorAll('.diff-num')[1]!.textContent).toBe('2');

    pressLine(t, 0, 5);
    const input = t.q<HTMLTextAreaElement>('.diff-comment-input');
    expect(input.getAttribute('aria-label')).toBe(
      'Comment on src/jump.ts, line 2',
    );
    expect(document.activeElement).toBe(input);
    await write(t, 'Use a quieter sound');

    expect(t.sent('runComments.add')).toEqual([
      {
        runId: RUN,
        path: 'src/jump.ts',
        from: { side: 'new', line: 2 },
        to: { side: 'new', line: 2 },
        text: 'Use a quieter sound',
      },
    ]);
    expect(t.root.querySelector('.diff-comment-form')).toBeNull();
    // Under its line, and in the bar with its file and line.
    const card = t.q('.diff-comment');
    expect(card.previousElementSibling).toBe(t.q('.diff-add'));
    expect(card.textContent).toContain('Use a quieter sound');
    expect(t.q('.run-comment-place').textContent).toBe('src/jump.ts, line 2');
    expect(t.q('.run-reply-send').textContent).toBe('Send review (1)');
    expect(t.q('.run-reply-input').getAttribute('placeholder')).toMatch(
      /Add a note to your comment/,
    );
  });

  it('picks a range with Shift and with the keyboard', async () => {
    const t = await setup();
    pressLine(t, 0, 3);
    t.q<HTMLButtonElement>('.diff-comment-form .quiet').click();
    pressLine(t, 0, 6, true);
    expect(t.all('.is-picked')).toHaveLength(4);
    expect(t.q('.diff-comment-input').getAttribute('aria-label')).toBe(
      'Comment on src/jump.ts, lines 1–3',
    );
    key(t.q('.diff-comment-input'), 'Escape');
    expect(t.root.querySelector('.diff-comment-form')).toBeNull();
    // The keyboard goes back to the lines.
    const code = t.all('.run-diff')[0]!;
    expect(document.activeElement).toBe(code);

    key(code, 'Home');
    key(code, 'ArrowDown');
    key(code, 'ArrowDown', true);
    expect(t.q('[role="status"].visually-hidden').textContent).toBe(
      "src/jump.ts, old line 2 to line 2: +const sound = 'boing';",
    );
    key(code, 'Enter');
    expect(t.q('.diff-comment-input').getAttribute('aria-label')).toBe(
      'Comment on src/jump.ts, old line 2 to line 2',
    );
  });

  it('sends every comment back with the reply as the note', async () => {
    const t = await setup([draft({})]);
    expect(t.q('.run-reply-send').textContent).toBe('Send review (1)');
    t.q('.run-comments-send').click();
    await flush();
    expect(t.sent('runComments.send')).toEqual([{ id: RUN, note: '' }]);
    expect(t.sent('runs.reply')).toEqual([]);

    // Without comments a reply to work under review still goes the same way.
    const u = await setup();
    u.q<HTMLTextAreaElement>('.run-reply-input').value = 'Try again';
    u.q('.run-reply-send').click();
    await flush();
    expect(u.sent('runComments.send')).toEqual([
      { id: RUN, note: 'Try again' },
    ]);
  });

  it('edits a comment, and deletes one with Undo', async () => {
    const t = await setup([draft({})]);
    t.q<HTMLButtonElement>('.run-comment-actions .quiet').click();
    const input = t.q<HTMLTextAreaElement>('.diff-comment-input');
    expect(input.value).toBe('Quieter');
    expect(document.activeElement).toBe(input);
    input.value = 'Much quieter';
    t.q<HTMLButtonElement>('.diff-comment-form button[type="submit"]').click();
    await flush();
    expect(t.sent('runComments.edit')).toEqual([
      { id: t.host.comments[0]!.id, text: 'Much quieter' },
    ]);
    expect(t.q('.diff-comment-text').textContent).toBe('Much quieter');

    t.q<HTMLButtonElement>('.run-comment-actions .danger').click();
    await flush();
    expect(t.root.querySelector('.diff-comment')).toBeNull();
    expect(t.q('.run-comments').textContent).toContain('Press a line number');
    const notice = t.notices.at(-1)!;
    expect(notice.text).toBe('Deleted the comment on src/jump.ts, line 2.');
    notice.action!.run();
    await flush();
    expect(t.sent('runComments.add').at(-1)).toMatchObject({
      path: 'src/jump.ts',
      text: 'Much quieter',
    });
    expect(t.q('.diff-comment-text').textContent).toBe('Much quieter');
  });

  it('follows changes from another window without touching a comment being written', async () => {
    const t = await setup();
    pressLine(t, 1, 1);
    const input = t.q<HTMLTextAreaElement>('.diff-comment-input');
    input.value = 'Half written';
    t.host.comments.push(draft({ text: 'From the other window' }));
    t.emit({
      type: 'event',
      event: 'runComments.changed',
      data: { runId: RUN },
    });
    await flush();
    expect(t.q('.diff-comment-text').textContent).toBe('From the other window');
    expect(t.q<HTMLTextAreaElement>('.diff-comment-input')).toBe(input);
    expect(input.value).toBe('Half written');
    // Opening another line keeps what is typed: finish it first.
    pressLine(t, 0, 4);
    expect(t.all('.diff-comment-form')).toHaveLength(1);
    expect(document.activeElement).toBe(input);
  });

  it('folds comments sent earlier and moves between files with N and P', async () => {
    const t = await setup([
      draft({ text: 'Already told', sentAt: '2026-12-09T09:30:00.000Z' }),
    ]);
    const folded = t.q<HTMLDetailsElement>('.run-comments-sent');
    expect(folded.open).toBe(false);
    expect(folded.querySelector('summary')!.textContent).toBe(
      'Sent earlier (1)',
    );
    expect(t.root.querySelector('.diff-comment')).toBeNull();

    const changes = t.q('.run-review-body');
    key(changes, 'n');
    expect(document.activeElement).toBe(t.all('.run-diff-file summary')[0]);
    key(document.activeElement!, 'n');
    expect(document.activeElement).toBe(t.all('.run-diff-file summary')[1]);
    key(document.activeElement!, 'p');
    expect(document.activeElement).toBe(t.all('.run-diff-file summary')[0]);
  });

  it('picks the lines of code selected with the mouse and offers Comment', async () => {
    const t = await setup();
    const code = t.all('.run-diff')[0]!;
    const first = code.querySelector('.diff-row[data-index="4"] .diff-code')!;
    const last = code.querySelector('.diff-row[data-index="6"] .diff-code')!;
    getSelection()!.setBaseAndExtent(first.firstChild!, 2, last.firstChild!, 4);
    code.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(t.all('.is-picked')).toHaveLength(3);
    const offer = t.q<HTMLButtonElement>('.diff-comment-pick');
    expect(offer.previousElementSibling).toBe(
      code.querySelector('.diff-row[data-index="6"]'),
    );
    // A press on Comment itself picks nothing again.
    offer.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    offer.click();
    expect(t.q('.diff-comment-input').getAttribute('aria-label')).toBe(
      'Comment on src/jump.ts, old line 2 to line 3',
    );
  });

  it('moves the keyboard to the next card, or the lines, after a Delete', async () => {
    const t = await setup([
      draft({ text: 'First' }),
      draft({
        text: 'Second',
        from: { side: 'new', line: 3 },
        to: { side: 'new', line: 3 },
      }),
    ]);
    const deleteIn = (card: HTMLElement) =>
      card.querySelector<HTMLButtonElement>('.danger')!;
    deleteIn(t.all('.diff-comment')[0]!).focus();
    deleteIn(t.all('.diff-comment')[0]!).click();
    await flush();
    expect(document.activeElement?.textContent).toBe('Edit');
    expect(
      document.activeElement?.closest('.diff-comment')?.textContent,
    ).toContain('Second');
    deleteIn(t.q('.diff-comment')).click();
    await flush();
    expect(document.activeElement).toBe(t.all('.run-diff')[0]);
  });

  it('keeps a comment being written from going with the review', async () => {
    const t = await setup([draft({})]);
    pressLine(t, 1, 1);
    const input = t.q<HTMLTextAreaElement>('.diff-comment-input');
    input.value = 'Not saved yet';
    t.q('.run-reply-send').focus();
    t.q('.run-comments-send').click();
    await flush();
    expect(t.sent('runComments.send')).toEqual([]);
    expect(document.activeElement).toBe(input);
    expect(t.notices.at(-1)?.text).toBe(
      'Save or cancel the comment you are writing first.',
    );
  });

  it('leaves N and P alone while the conversation shows', async () => {
    const t = await setup();
    t.q('.run-tab:nth-child(3)').click();
    const changes = t.q('.run-review');
    const before = document.activeElement;
    key(changes, 'n');
    expect(document.activeElement).toBe(before);
  });
});
