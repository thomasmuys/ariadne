import { describe, expect, it } from 'vitest';
import {
  callInput,
  mergeCall,
  resultOf,
  staysInFolder,
  toolEvent,
  type AcpCall,
} from './acp-calls.ts';
import { outcome } from './acp-session.ts';

const folder = '/work';

function call(update: Record<string, unknown>): AcpCall {
  const merged = mergeCall(undefined, { toolCallId: 'c1', ...update });
  if (!merged) throw new Error('no call');
  return merged;
}

describe('mergeCall', () => {
  it('builds a call from its updates and ignores what names none', () => {
    const first = call({ title: 'ls', kind: 'execute', status: 'pending' });
    const next = mergeCall(first, {
      toolCallId: 'c1',
      status: 'completed',
      locations: [{ path: '/work/a' }, { line: 3 }, 'x'],
    });
    expect(next).toMatchObject({
      title: 'ls',
      kind: 'execute',
      status: 'completed',
      locations: ['/work/a'],
    });
    expect(mergeCall(first, { title: 'no id' })).toBe(first);
    expect(mergeCall(undefined, null)).toBeUndefined();
  });

  it('keeps a bounded number of locations and content items', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ path: `/f${i}` }));
    expect(call({ locations: many }).locations).toHaveLength(50);
  });
});

describe('callInput', () => {
  it('shows a command, a file or a URL', () => {
    expect(
      callInput(
        call({ kind: 'execute', title: 'Run', rawInput: { command: 'ls' } }),
        folder,
      ),
    ).toEqual({ command: 'ls', title: 'Run' });
    expect(
      callInput(
        call({
          kind: 'edit',
          title: 'Edit',
          content: [
            {
              type: 'diff',
              path: '/work/src/a.ts',
              oldText: 'a',
              newText: 'b',
            },
          ],
        }),
        folder,
      ),
    ).toEqual({ file_path: 'src/a.ts', title: 'Edit', new_text: 'b' });
    expect(
      callInput(
        call({ kind: 'fetch', rawInput: { url: 'https://x' } }),
        folder,
      ),
    ).toMatchObject({ url: 'https://x' });
    expect(
      callInput(
        call({ kind: 'other', title: 'mcp', rawInput: { a: 1 } }),
        folder,
      ),
    ).toEqual({ title: 'mcp', input: { a: 1 } });
  });

  it('names unknown kinds as a plain tool', () => {
    expect(toolEvent(call({ kind: 'teleport' }), folder)).toMatchObject({
      kind: 'tool',
      name: 'Tool',
    });
  });
});

describe('resultOf', () => {
  it('records the text a call showed and the files it wrote', () => {
    const done = call({
      kind: 'edit',
      status: 'completed',
      content: [
        { type: 'content', content: { type: 'text', text: 'ok' } },
        { type: 'diff', path: '/work/new.ts', newText: 'x' },
        { type: 'diff', path: '/work/old.ts', oldText: 'a', newText: 'b' },
      ],
    });
    expect(resultOf(done, folder)).toEqual({
      events: [
        {
          kind: 'toolResult',
          toolUseId: 'c1',
          text: 'ok\nChanged new.ts\nChanged old.ts',
          isError: false,
        },
      ],
      files: [
        { path: 'new.ts', change: 'written' },
        { path: 'old.ts', change: 'edited' },
      ],
    });
  });

  it('records no files for a failed call', () => {
    const failed = call({
      kind: 'edit',
      status: 'failed',
      content: [{ type: 'diff', path: '/work/a.ts', newText: 'x' }],
    });
    expect(resultOf(failed, folder)).toMatchObject({
      events: [{ isError: true }],
      files: [],
    });
    expect(
      resultOf(call({ status: 'failed' }), folder).events[0],
    ).toMatchObject({ text: 'Failed.' });
  });
});

describe('staysInFolder', () => {
  it('is true only when every file is inside the folder', () => {
    expect(staysInFolder(call({ locations: [{ path: 'a.ts' }] }), folder)).toBe(
      true,
    );
    expect(
      staysInFolder(
        call({ locations: [{ path: '/work/a.ts' }, { path: '/work/../etc' }] }),
        folder,
      ),
    ).toBe(false);
    expect(staysInFolder(call({}), folder)).toBe(false);
  });
});

describe('outcome', () => {
  const options = [
    { optionId: 'always', kind: 'allow_always' },
    { optionId: 'once', kind: 'allow_once' },
    { optionId: 'no', kind: 'reject_once' },
  ];

  it('picks the matching option, once rather than always', () => {
    expect(outcome(options, { allow: true })).toEqual({
      outcome: { outcome: 'selected', optionId: 'once' },
    });
    expect(outcome(options, { allow: false, message: 'no' })).toEqual({
      outcome: { outcome: 'selected', optionId: 'no' },
    });
  });

  it('cancels when no option matches', () => {
    expect(outcome([], { allow: true })).toEqual({
      outcome: { outcome: 'cancelled' },
    });
  });
});
