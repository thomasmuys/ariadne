import { describe, expect, it } from 'vitest';
import { sizeNote } from './instructions-text.ts';

const state = (
  chars: number,
  level: 'ok' | 'long' | 'cut',
  followed = true,
) => ({
  projectId: '00000000-0000-4000-a000-000000000001',
  pageId: '00000000-0000-4000-a000-000000000002',
  chars,
  level,
  followed,
  fileOnly: false,
  digest: null,
});

describe('the Instructions page’s size note', () => {
  it('says who follows the page and how long it is, with what to do', () => {
    expect(sizeNote(state(0, 'ok', false))).toBe(
      'Followed in every chat and run in this project, once you write under the headings',
    );
    expect(sizeNote(state(1, 'ok'))).toBe(
      'Followed in every chat and run in this project · 1 character',
    );
    expect(sizeNote(state(9_120, 'long'))).toBe(
      'Followed in every chat and run in this project · 9,120 characters, past the advised 8,000: shorter instructions are followed better',
    );
    expect(sizeNote(state(40_000, 'cut'))).toBe(
      'Followed in every chat and run in this project · 40,000 characters: chats and runs get only the first 32 KB',
    );
  });

  it('says the page is not sent while the repository’s file is used', () => {
    expect(sizeNote({ ...state(10, 'ok'), fileOnly: true })).toBe(
      'Not sent to chats and runs: the project uses the repository’s AGENTS.md instead (Settings › Projects)',
    );
  });
});
