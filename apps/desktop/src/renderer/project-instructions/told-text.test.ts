import type { Told } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { changedText, runToldRows, usedFiles, usedLinks } from './told-text.ts';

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
  it('marks only a partial file and keeps the note about omitted repositories', () => {
    const files = ['game/CLAUDE.md', 'game/AGENTS.md'];
    const used = usedFiles(
      told({
        files,
        cutFiles: [{ index: 1, chars: 1234 }],
        leftOut: ['tools'],
      }),
    );
    expect(used[0]?.text).toBe('game/CLAUDE.md');
    expect(used[1]?.text).toBe('game/AGENTS.md (first part only)');
    expect(used[1]?.title).toContain('1,234 characters');
    expect(used[1]?.title).toContain('Left out to keep it short: tools');
    expect(usedFiles(told({ files })).map((file) => file.text)).toEqual(files);
  });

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

  it('says where the shared folder was, or why it wasn’t sent', () => {
    const shared = (state: 'sent' | 'missing' | 'cloud') =>
      runToldRows(
        told({ projectMemory: null, sharedFolder: { path: '/s', state } }),
        NOW,
      ).find((row) => row.label === 'Shared files')?.detail;
    expect(shared('sent')).toBe('/s: it may read and write there.');
    expect(shared('missing')).toBe(
      '/s wasn’t there, so it started without it.',
    );
    expect(shared('cloud')).toMatch(/^Not sent: a cloud run/);
    // None, or a run from before: no row.
    expect(
      runToldRows(told(), NOW).some((row) => row.label === 'Shared files'),
    ).toBe(false);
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

  it('names both Memory pages a run got, and says when it got none', () => {
    const page = { ...told().instructions!, digest: undefined };
    const rows = runToldRows(
      told({ memory: page, projectMemory: { ...page, cut: true } }),
      NOW,
    );
    expect(rows.map((row) => row.label)).toEqual([
      'Project instructions',
      'Your memory',
      'Project memory',
      'Repository files',
    ]);
    expect(rows[2]!.detail).toContain('only its start went');
    expect(rows[2]!.open).toEqual({ pageId: PAGE, versionId: 4 });
    const none = runToldRows(told({ memory: null, projectMemory: null }), NOW);
    expect(none[1]!.detail).toContain('this project doesn’t use it');
    expect(none[2]!.detail).toBe('None: the project’s Memory page was empty.');
    // Runs from before got neither.
    expect(runToldRows(told(), NOW)[1]).toEqual({
      label: 'Memory',
      detail: 'Not sent: this run started before runs got Memory pages.',
    });
    expect(
      usedLinks(told({ memory: page, projectMemory: page }), NOW).map(
        (link) => link.text,
      ),
    ).toEqual(['Instructions', 'Memory', 'Project memory']);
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
