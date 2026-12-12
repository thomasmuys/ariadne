import type { Told } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { changedText, runToldRows, usedLinks } from './told-text.ts';

const PAGE = '00000000-0000-4000-8000-0000000000d1';
const NOW = new Date('2026-12-09T12:00:00');

const told = (fields: Partial<Told> = {}): Told => ({
  at: '2026-12-09T09:00:00.000Z',
  instructions: {
    pageId: PAGE,
    versionId: 4,
    versionAt: new Date('2026-12-09T08:59:00').toISOString(),
    chars: 1,
    cut: false,
    digest: 'a',
  },
  memory: null,
  files: [],
  ...fields,
});

describe('what an agent was told, in words', () => {
  it('names the instructions’ version and size, and whether they were cut', () => {
    const [instructions, memory, files] = runToldRows(told(), NOW);
    expect(memory).toMatchObject({ label: 'Memory' });
    expect(instructions).toMatchObject({
      label: 'Project instructions',
      open: { pageId: PAGE, versionId: 4 },
    });
    expect(instructions!.detail).toMatch(/^Version of Today .* · 1 character$/);
    expect(files!.detail).toBe(
      'None: no instruction files in its folder for this agent.',
    );
    const cut = runToldRows(
      told({
        instructions: { ...told().instructions!, chars: 40_000, cut: true },
      }),
      NOW,
    )[0]!;
    expect(cut.detail).toContain(
      '40,000 characters · only the first 32 KB went',
    );
  });

  it('lists the repository files, one or many', () => {
    expect(runToldRows(told({ files: ['AGENTS.md'] }))[2]!.detail).toBe(
      'AGENTS.md: the agent reads it itself.',
    );
  });

  it('says a run from before recorded nothing', () => {
    expect(runToldRows(null)).toEqual([
      expect.objectContaining({ label: 'Not recorded' }),
    ]);
  });

  it('links a chat reply’s Instructions and Memory, and nothing for none', () => {
    expect(usedLinks(null)).toEqual([]);
    expect(usedLinks(told({ instructions: null }))).toEqual([]);
    const memory = {
      ...told().instructions!,
      versionId: null,
      versionAt: null,
    };
    expect(usedLinks(told({ memory }), NOW).map((link) => link.text)).toEqual([
      'Instructions',
      'Memory',
    ]);
    expect(usedLinks(told({ memory }), NOW)[1]!.title).toBe(
      'As it was then · 1 character',
    );
    // A cut Memory page says so in its own words.
    expect(
      usedLinks(told({ memory: { ...memory, cut: true } }), NOW)[1]!.title,
    ).toBe('As it was then · 1 character · only its start went');
  });

  it('says what changed since the run got its instructions', () => {
    expect(changedText(told(), 'b')).toBe(
      'Instructions changed since this run started.',
    );
    expect(changedText(told(), null)).toContain('were removed');
    expect(changedText(told({ instructions: null }), 'b')).toContain(
      'started without them',
    );
  });
});
