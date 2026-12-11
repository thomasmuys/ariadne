import Database from 'better-sqlite3';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileProgress, LogRoot, ScanMessage } from './protocol.ts';
import { scanLogs } from './scan.ts';

/*
 * Gemini CLI, Copilot CLI and Antigravity CLI. The Gemini chat and the
 * Copilot store were made by the real CLIs (0.73 and 1.0.125) on stand-in
 * model servers; the last lines of the chat were added by hand in the
 * same shape. Antigravity CLI could not be installed here: its database
 * is a stand-in built as ccusage reads the real one.
 */

const FIXTURES = join(import.meta.dirname, 'fixtures');
const GEMINI_SESSION = 'aaf51384-b655-4d98-9c34-17cfa23fa878';
const COPILOT_SESSION = '9dc788c7-0fe9-4fa7-b82e-0d2d9d97d48e';
const CONVERSATION = '3f9a1c2e-0b4d-4e6f-8a7b-9c0d1e2f3a4b';

let home: string;
let roots: LogRoot[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ariadne-scan-tools-'));
  roots = [
    { tool: 'gemini', connection: 'gemini', folder: home },
    { tool: 'copilot', connection: 'copilot', folder: join(home, '.copilot') },
    { tool: 'antigravity', connection: 'antigravity', folder: home },
  ];
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

function scan(known: FileProgress[] = []) {
  const messages: ScanMessage[] = [];
  scanLogs({ roots, known }, (message) => messages.push(message));
  const files = messages.flatMap((message) =>
    message.type === 'file' ? [message] : [],
  );
  return { files, done: messages.at(-1) };
}

const turnsOf = (files: ReturnType<typeof scan>['files']) =>
  files.flatMap((file) => file.turns);

/** A Gemini CLI project folder, as the CLI makes it. */
function geminiProject(name: string, root: string | null): string {
  const project = join(home, '.gemini', 'tmp', name);
  mkdirSync(join(project, 'chats'), { recursive: true });
  if (root !== null) writeFileSync(join(project, '.project_root'), root);
  return project;
}

describe('reading Gemini CLI’s chats', () => {
  beforeEach(() => {
    const project = geminiProject('proj', '/home/me/proj');
    copyFileSync(
      join(FIXTURES, 'gemini-chat.jsonl'),
      join(project, 'chats', 'session-2026-12-11T21-57-aaf51384.jsonl'),
    );
  });

  it('counts each reply once, with its model, session and project folder', () => {
    const { files, done } = scan();
    expect(done).toEqual({ type: 'done', problem: null });
    expect(
      turnsOf(files).map((turn) => [
        turn.at,
        turn.model,
        turn.sessionId,
        turn.requestId,
        turn.cwd,
        turn.tokens,
      ]),
    ).toEqual([
      [
        '2026-12-11T21:57:47.190Z',
        'gemini-3.1-pro-preview-customtools',
        GEMINI_SESSION,
        '1d76c4d8-4fd6-4bd7-ad51-977bb593ee9a',
        '/home/me/proj',
        // 4,321 prompt and 3 of the tools' own, 4,000 of them cached;
        // 65 out and 12 thought.
        {
          input: 324,
          cacheRead: 4000,
          cacheWrite: 0,
          output: 77,
          reasoning: 12,
        },
      ],
      // Written first with no tokens, then again once the reply ended.
      [
        '2026-12-11T21:58:11.000Z',
        'gemini-3.1-pro-preview-customtools',
        GEMINI_SESSION,
        '7c1f3a2d-4b5e-4f6a-9b0c-1d2e3f4a5b6c',
        '/home/me/proj',
        {
          input: 700,
          cacheRead: 4300,
          cacheWrite: 0,
          output: 40,
          reasoning: 0,
        },
      ],
    ]);
    // The broken last line.
    expect(files[0]?.skipped).toBe(1);
  });

  it('goes on from where it stopped, knowing the session', () => {
    const first = scan();
    const path = first.files[0]?.progress.path ?? '';
    writeFileSync(
      path,
      readFileSync(path, 'utf8') +
        JSON.stringify({
          id: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
          timestamp: '2026-12-11T22:00:00.000Z',
          type: 'gemini',
          content: 'More.',
          tokens: { input: 10, output: 5, cached: 0, thoughts: 0, total: 15 },
          model: 'gemini-3-flash-preview',
        }) +
        '\n',
    );
    const again = scan(first.files.map((file) => file.progress));
    expect(turnsOf(again.files)).toEqual([
      {
        at: '2026-12-11T22:00:00.000Z',
        model: 'gemini-3-flash-preview',
        sessionId: GEMINI_SESSION,
        requestId: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
        cwd: '/home/me/proj',
        tokens: {
          input: 10,
          cacheRead: 0,
          cacheWrite: 0,
          output: 5,
          reasoning: 0,
        },
      },
    ]);
  });

  it('counts a subagent’s replies as its parent session’s', () => {
    const project = geminiProject('other', null);
    const folder = join(project, 'chats', GEMINI_SESSION);
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'sub-1.jsonl'),
      [
        { sessionId: 'sub-1', projectHash: 'x', kind: 'subagent' },
        {
          id: 'f0e1d2c3-b4a5-4968-8776-a5b4c3d2e1f0',
          timestamp: '2026-12-11T22:01:00.000Z',
          type: 'gemini',
          tokens: { input: 100, output: 20, cached: 0 },
          model: 'gemini-3-flash-preview',
        },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n') + '\n',
    );
    const sub = scan().files.find((file) =>
      file.progress.path.endsWith('sub-1.jsonl'),
    );
    expect(sub?.turns.map((turn) => [turn.sessionId, turn.cwd])).toEqual([
      // An older project folder, named by a hash, says no folder.
      [GEMINI_SESSION, null],
    ]);
  });

  it('reads an older chat kept whole, again whenever it is written anew', () => {
    const project = geminiProject('old', '/home/me/old');
    const chat = (replies: number) =>
      JSON.stringify(
        {
          sessionId: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
          projectHash: 'abc',
          messages: Array.from({ length: replies }, (_, index) => ({
            id: `reply-${index}`,
            timestamp: `2026-06-0${index + 1}T10:00:00.000Z`,
            type: 'gemini',
            content: 'Hi.',
            tokens: { input: 50, output: 5, cached: 0, thoughts: 0, total: 55 },
            model: 'gemini-2.5-pro',
          })),
        },
        null,
        2,
      );
    const path = join(
      project,
      'chats',
      'session-2026-06-01T10-00-b1c2d3e4.json',
    );
    writeFileSync(path, chat(1));
    const first = scan().files.find((file) => file.progress.path === path);
    expect(first?.turns.map((turn) => turn.requestId)).toEqual(['reply-0']);
    // Read whole each time, so what it skipped is counted anew, not added.
    expect(first?.wholeFile).toBe(true);
    writeFileSync(path, chat(2));
    const later = scan(first ? [first.progress] : []).files.find(
      (file) => file.progress.path === path,
    );
    // Read whole again; the store keeps each reply once.
    expect(later?.turns.map((turn) => turn.requestId)).toEqual([
      'reply-0',
      'reply-1',
    ]);
    const unchanged = scan(later ? [later.progress] : []).files;
    expect(unchanged.filter((file) => file.progress.path === path)).toEqual([]);
  });
});

describe('reading Copilot CLI’s session store', () => {
  let store: string;

  beforeEach(() => {
    mkdirSync(join(home, '.copilot'));
    store = join(home, '.copilot', 'session-store.db');
    const db = new Database(store);
    db.exec(readFileSync(join(FIXTURES, 'copilot-session-store.sql'), 'utf8'));
    db.close();
  });

  it('counts each request, with its model, session and folder', () => {
    const { files, done } = scan();
    expect(done).toEqual({ type: 'done', problem: null });
    expect(turnsOf(files)).toEqual([
      {
        at: '2026-12-11T21:50:40.557Z',
        model: 'fake-model',
        sessionId: COPILOT_SESSION,
        requestId: '417e0c15-52ab-4727-ba21-d51f3622bec6',
        cwd: '/tmp',
        // 1,234 in, 1,000 of them cached; 56 out, 7 of them reasoning.
        tokens: {
          input: 234,
          cacheRead: 1000,
          cacheWrite: 0,
          output: 56,
          reasoning: 7,
        },
      },
      expect.objectContaining({
        sessionId: '30eb5d8c-0633-42b6-8d31-b1fe9eb3c47b',
        cwd: '/tmp/acpcwd',
      }),
    ]);
  });

  it('reads only the rows added since, and none when nothing changed', () => {
    const first = scan();
    expect(scan(first.files.map((file) => file.progress)).files).toEqual([]);
    const db = new Database(store);
    db.prepare(
      `INSERT INTO assistant_usage_events (session_id, model, input_tokens,
         output_tokens, cache_read_tokens, cache_write_tokens,
         reasoning_tokens, created_at, event_id)
       VALUES (?, 'gpt-6-sol', 300, 30, 0, 0, 0, '2026-12-11 22:10:00', NULL)`,
    ).run(COPILOT_SESSION);
    db.close();
    const known = first.files.at(-1)?.progress;
    const again = scan(known ? [known] : []);
    expect(turnsOf(again.files)).toEqual([
      expect.objectContaining({
        // SQLite's own time, which is UTC.
        at: '2026-12-11T22:10:00.000Z',
        model: 'gpt-6-sol',
        requestId: `${COPILOT_SESSION}#3`,
      }),
    ]);
  });

  it('says so of a store whose form it doesn’t know', () => {
    rmSync(store);
    const db = new Database(store);
    db.exec(
      'CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, tokens INTEGER)',
    );
    db.close();
    expect(scan().done).toEqual({
      type: 'done',
      problem: expect.stringMatching(/^Could not read .*session-store\.db\.$/),
    });
  });

  it('reads nothing from a store without usage, and says no problem', () => {
    rmSync(store);
    new Database(store).close();
    const { files, done } = scan();
    expect(turnsOf(files)).toEqual([]);
    expect(done).toEqual({ type: 'done', problem: null });
  });
});

/** Protocol Buffers' wire format, enough to build Antigravity's records. */
const varint = (value: number): number[] => {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return bytes;
};
const num = (field: number, value: number) => [
  ...varint(field * 8),
  ...varint(value),
];
const bytes = (field: number, value: number[] | string) => {
  const body =
    typeof value === 'string' ? [...Buffer.from(value, 'utf8')] : value;
  return [...varint(field * 8 + 2), ...varint(body.length), ...body];
};
const time = (iso: string) => {
  const ms = Date.parse(iso);
  return [...num(1, Math.floor(ms / 1000)), ...num(2, (ms % 1000) * 1e6)];
};

interface Call {
  usage: number[];
  at?: string;
  model?: string;
  steps?: number[];
}

const callRecord = ({ usage, at, model, steps = [] }: Call) =>
  Uint8Array.from([
    ...bytes(1, [
      ...num(3, 1018),
      ...bytes(4, usage),
      ...(at ? bytes(9, bytes(4, time(at))) : []),
      ...(model ? bytes(19, model) : []),
    ]),
    ...steps.flatMap((step) => num(2, step)),
  ]);

describe('reading Antigravity CLI’s conversations (stand-in)', () => {
  let path: string;

  beforeEach(() => {
    const folder = join(home, '.gemini', 'antigravity-cli', 'conversations');
    mkdirSync(folder, { recursive: true });
    path = join(folder, `${CONVERSATION}.db`);
    const db = new Database(path);
    db.exec(`
      CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB);
      CREATE TABLE trajectory_metadata_blob (data BLOB);`);
    const insert = db.prepare('INSERT INTO gen_metadata VALUES (?, ?)');
    insert.run(
      0,
      callRecord({
        usage: [
          ...num(2, 900),
          ...num(3, 150),
          ...num(5, 2000),
          ...num(9, 50),
          ...num(10, 100),
          ...bytes(11, 'resp-1'),
        ],
        at: '2026-12-11T09:00:00.250Z',
        model: 'Gemini 3.6 Flash (High)',
      }),
    );
    // A newer version's call with no time: its step's.
    insert.run(
      1,
      callRecord({
        usage: [...num(2, 400), ...num(10, 20), ...bytes(7, 'msg-2')],
        steps: [4],
      }),
    );
    db.prepare('INSERT INTO steps VALUES (4, ?)').run(
      Uint8Array.from(bytes(8, time('2026-12-11T09:05:00.000Z'))),
    );
    // No usage: a call that spent nothing yet.
    insert.run(2, callRecord({ usage: [] }));
    // Not a record at all.
    insert.run(3, Uint8Array.from([0xff, 0xff, 0xff]));
    // No time of its own or its steps': the conversation's start.
    insert.run(4, callRecord({ usage: [...num(2, 7), ...num(3, 1)] }));
    db.prepare('INSERT INTO trajectory_metadata_blob VALUES (?)').run(
      Uint8Array.from(bytes(2, time('2026-12-11T08:59:00.000Z'))),
    );
    db.close();
  });

  it('counts each model call it can read, and skips what it can’t', () => {
    const [file] = scan().files.filter((each) => each.turns.length > 0);
    expect(
      file?.turns.map((turn) => [
        turn.at,
        turn.model,
        turn.sessionId,
        turn.requestId,
        turn.tokens,
      ]),
    ).toEqual([
      [
        '2026-12-11T09:00:00.250Z',
        'gemini-3.6-flash',
        CONVERSATION,
        'resp-1',
        {
          input: 900,
          cacheRead: 2000,
          cacheWrite: 0,
          output: 150,
          reasoning: 50,
        },
      ],
      [
        '2026-12-11T09:05:00.000Z',
        null,
        CONVERSATION,
        'msg-2',
        { input: 400, cacheRead: 0, cacheWrite: 0, output: 20, reasoning: 0 },
      ],
      [
        '2026-12-11T08:59:00.000Z',
        null,
        CONVERSATION,
        `${CONVERSATION}#4`,
        { input: 7, cacheRead: 0, cacheWrite: 0, output: 1, reasoning: 0 },
      ],
    ]);
    expect(file?.skipped).toBe(1);
  });

  it('reads a conversation again only once it changed, from the next call', () => {
    const first = scan();
    const known = first.files.map((file) => file.progress);
    expect(scan(known).files).toEqual([]);
    const db = new Database(path);
    db.prepare('INSERT INTO gen_metadata VALUES (5, ?)').run(
      callRecord({ usage: num(2, 33), at: '2026-12-11T10:00:00.000Z' }),
    );
    db.close();
    expect(turnsOf(scan(known).files).map((turn) => turn.requestId)).toEqual([
      `${CONVERSATION}#5`,
    ]);
  });

  it('says so of a file it can’t open, and reads the rest', () => {
    const folder = join(home, '.gemini', 'antigravity-cli', 'conversations');
    writeFileSync(join(folder, 'junk.db'), 'not sqlite');
    // One that is a database but no conversation (its summaries): nothing.
    new Database(join(folder, 'conversation_summaries.db')).close();
    const { files, done } = scan();
    expect(turnsOf(files)).toHaveLength(3);
    expect(done).toEqual({
      type: 'done',
      problem: expect.stringMatching(/^Could not read .*junk\.db\.$/),
    });
  });

  it('reads a broken time or a negative number without giving up on the call', () => {
    const db = new Database(path);
    db.prepare('INSERT INTO gen_metadata VALUES (5, ?)').run(
      Uint8Array.from([
        ...bytes(1, [
          ...bytes(4, [
            ...num(2, 11),
            ...varint(8 * 8),
            ...Array<number>(9).fill(0xff),
            0x01,
          ]),
          ...bytes(9, bytes(4, num(1, 2 ** 52))),
        ]),
      ]),
    );
    db.close();
    const turn = turnsOf(scan().files).find(
      (each) => each.requestId === `${CONVERSATION}#5`,
    );
    // No time of its own that is one: the conversation's start.
    expect(turn).toMatchObject({
      at: '2026-12-11T08:59:00.000Z',
      tokens: { input: 11 },
    });
  });

  it('reads the last calls again until their usage comes', () => {
    const known = scan().files.map((file) => file.progress);
    const db = new Database(path);
    db.prepare('INSERT INTO gen_metadata VALUES (5, ?)').run(
      callRecord({ usage: [] }),
    );
    db.close();
    const waiting = scan(known).files;
    expect(turnsOf(waiting)).toEqual([]);
    const later = new Database(path);
    later
      .prepare('UPDATE gen_metadata SET data = ? WHERE idx = 5')
      .run(callRecord({ usage: num(2, 44), at: '2026-12-11T10:00:00.000Z' }));
    later.close();
    const again = scan(waiting.map((file) => file.progress));
    expect(turnsOf(again.files).map((turn) => turn.requestId)).toEqual([
      `${CONVERSATION}#5`,
    ]);
  });
});
