import { describe, expect, it } from 'vitest';
import {
  buildOf,
  buildsSince,
  daysOf,
  entryFor,
  groupChanges,
  guessKind,
  kindOf,
  mergeChangelogs,
  notesByKind,
  parseChangelog,
  plainLine,
  pullsAfter,
  splitKind,
  upkeepLine,
  whatsNewLines,
  type BuildEntry,
} from './changelog.ts';
import data from './changelog.json' with { type: 'json' };

const entry = (build: number, through: number, upkeep = 0): BuildEntry => ({
  build,
  date: '2026-12-10',
  through,
  changes: [{ pr: through, text: `Change ${through}` }],
  upkeep,
});

describe('the shipped changelog', () => {
  const changelog = parseChangelog(data);

  it('reads, newest build first, back to the v2 start', () => {
    const builds = changelog.builds.map((b) => b.build);
    expect(builds).toEqual([...builds].sort((a, b) => b - a));
    expect(new Set(builds).size).toBe(builds.length);
    expect(changelog.builds.at(-1)?.changes[0]?.pr).toBe(300);
  });

  it('gives every change a kind', () => {
    for (const b of changelog.builds) {
      for (const change of b.changes) expect(change.kind).toBeDefined();
    }
  });

  it('lists each pull request once, in a build after the one before', () => {
    // A pull request can list several changes, all in the build that shipped it.
    const prs = changelog.builds.flatMap((b) => [
      ...new Set(b.changes.map((c) => c.pr)),
    ]);
    expect(new Set(prs).size).toBe(prs.length);
    for (const b of changelog.builds) {
      expect(b.changes.length + b.upkeep).toBeGreaterThan(0);
      for (const change of b.changes) expect(change.text).toMatch(/[.!?…]$/);
    }
  });
});

describe('parseChangelog', () => {
  it('refuses entries it cannot read', () => {
    expect(() => parseChangelog({})).toThrow('no builds');
    expect(() =>
      parseChangelog({ builds: [{ ...entry(1, 1), date: '10/12' }] }),
    ).toThrow('entry 0');
    expect(() =>
      parseChangelog({ builds: [{ ...entry(1, 1), changes: [{ pr: 1 }] }] }),
    ).toThrow('entry 0');
  });
});

describe('mergeChangelogs', () => {
  it('adds only builds newer than the base, whose lines win', () => {
    const base = { builds: [{ ...entry(5, 50), changes: [] }, entry(4, 40)] };
    const published = { builds: [entry(7, 70), entry(6, 60), entry(5, 50)] };
    const merged = mergeChangelogs(base, published);
    expect(merged.builds.map((b) => b.build)).toEqual([7, 6, 5, 4]);
    expect(merged.builds[2]?.changes).toEqual([]);
  });
});

/** The words of each What's new line, for tests that don't look at kinds. */
const texts = (body: string) => whatsNewLines(body)?.map((line) => line.text);

describe('whatsNewLines', () => {
  it('reads the section up to the next heading', () => {
    const body = [
      '## Summary',
      'Internal words.',
      "## What's new",
      '',
      '- Pages open faster.',
      '* Tasks keep their order.',
      '<!-- one line per change -->',
      '## Try it',
      '1. Open a page.',
    ].join('\r\n');
    expect(texts(body)).toEqual([
      'Pages open faster.',
      'Tasks keep their order.',
    ]);
  });

  it('tells a missing section from one that says nothing changed', () => {
    expect(texts('## Try it\n1. Open it.')).toBeUndefined();
    expect(texts('## What’s new\nNothing a user sees.')).toEqual([]);
    expect(texts("## what's new\n- None\n")).toEqual([]);
  });

  it('keeps real lines that start with Nothing', () => {
    expect(
      texts(
        "## What's new\n- Better sync.\n- Nothing is lost when the app crashes.",
      ),
    ).toEqual(['Better sync.', 'Nothing is lost when the app crashes.']);
  });

  it('leaves out code, list numbers and check boxes, and stops at any heading', () => {
    const body = [
      "## What's new",
      '1. Faster pages.',
      '- [x] Kept order.',
      '```',
      'const x = 1;',
      '```',
      '### Details',
      '- Not this.',
    ].join('\n');
    expect(texts(body)).toEqual(['Faster pages.', 'Kept order.']);
  });

  it('skips HTML comments, even over several lines', () => {
    expect(
      texts(
        "## What's new\n<!-- one line\nper change -->\n- New: Real.\n<!-- note -->",
      ),
    ).toEqual(['Real.']);
  });

  it('caps what it takes from an untrusted body', () => {
    const many = Array.from({ length: 50 }, (_, i) => `- Line ${i}`);
    const lines = texts(
      ["## What's new", 'x'.repeat(1000), ...many].join('\n'),
    )!;
    expect(lines).toHaveLength(10);
    expect(lines[0]).toHaveLength(200);
  });
});

describe('kinds', () => {
  it('reads a kind prefix and leaves other lines alone', () => {
    expect(splitKind('New: Comment on a task')).toEqual({
      kind: 'new',
      text: 'Comment on a task',
    });
    expect(splitKind('fixed - Tasks keep their order')).toEqual({
      kind: 'fixed',
      text: 'Tasks keep their order',
    });
    expect(splitKind('(Changed): Faster boards').kind).toBe('improved');
    expect(splitKind('Added — Cc and Bcc').kind).toBe('new');
    expect(splitKind('Note: this is a line')).toEqual({
      kind: undefined,
      text: 'Note: this is a line',
    });
    expect(splitKind('New pages open faster.').kind).toBeUndefined();
  });

  it('gives What’s new lines the kind they name, prefix taken off', () => {
    expect(
      whatsNewLines(
        "## What's new\n- New: **Comment** on a task\n- Fixed: Tips no longer cover the board.\n- Faster boards.",
      ),
    ).toEqual([
      { kind: 'new', text: 'Comment on a task.' },
      { kind: 'fixed', text: 'Tips no longer cover the board.' },
      { kind: undefined, text: 'Faster boards.' },
    ]);
  });

  it('guesses a kind for lines that name none', () => {
    expect(guessKind('Fix the board')).toBe('fixed');
    expect(guessKind('Typing no longer stutters.')).toBe('fixed');
    expect(guessKind('Search works again after an import.')).toBe('fixed');
    expect(guessKind('Each site has Block again.')).toBe('improved');
    expect(guessKind('Opening it again is quicker.')).toBe('improved');
    expect(guessKind('Add a calendar view')).toBe('new');
    expect(guessKind('Boards scroll smoothly.')).toBe('improved');
    expect(kindOf({ pr: 1, text: 'Fix it.', kind: 'new' })).toBe('new');
  });

  it('groups changes New, Improved, Fixed, keeping their order', () => {
    const groups = groupChanges([
      { pr: 1, text: 'A.', kind: 'fixed' },
      { pr: 2, text: 'B.', kind: 'new' },
      { pr: 3, text: 'C.', kind: 'fixed' },
    ]);
    expect(groups.map((g) => [g.label, g.changes.map((c) => c.pr)])).toEqual([
      ['New', [2]],
      ['Fixed', [1, 3]],
    ]);
  });

  it('reads kinds from the file and drops ones it does not know', () => {
    const read = parseChangelog({
      builds: [
        {
          ...entry(1, 1),
          changes: [
            { pr: 1, text: 'A.', kind: 'fixed' },
            { pr: 2, text: 'B.', kind: 'removed' },
          ],
        },
      ],
    });
    expect(read.builds[0]?.changes).toEqual([
      { pr: 1, text: 'A.', kind: 'fixed' },
      { pr: 2, text: 'B.' },
    ]);
  });
});

describe('entryFor', () => {
  it('takes What’s new lines, else the title, and counts upkeep', () => {
    const made = entryFor({
      build: 9,
      date: '2026-12-11',
      previousThrough: 600,
      pulls: [
        { number: 601, title: 'Show an update size', body: '## Try it\n1.' },
        { number: 602, title: 'Refactor', body: "## What's new\nNothing." },
        {
          number: 603,
          title: 'Tidy',
          body: "## What's new\n- One.\n- Two.",
        },
        { number: 604, title: 'Unread body', body: undefined },
      ],
    });
    expect(made).toEqual({
      build: 9,
      date: '2026-12-11',
      through: 604,
      changes: [
        { pr: 601, text: 'Show an update size.', kind: 'improved' },
        { pr: 603, text: 'One.', kind: 'improved' },
        { pr: 603, text: 'Two.', kind: 'improved' },
        { pr: 604, text: 'Unread body.', kind: 'improved' },
      ],
      upkeep: 1,
    });
  });

  it('keeps where the last build stopped when nothing merged', () => {
    expect(
      entryFor({
        build: 9,
        date: '2026-12-11',
        previousThrough: 606,
        pulls: [],
      }).through,
    ).toBe(606);
  });
});

describe('pullsAfter', () => {
  const subjects = [
    'Add empty README',
    'Start Ariadne v2 (#292)',
    'Add pages (#307)',
    'Fix a typo',
    'Search pages (#308)',
  ];

  it('lists pull requests merged after the given one', () => {
    expect(pullsAfter(subjects, 292)).toEqual([
      { number: 307, title: 'Add pages' },
      { number: 308, title: 'Search pages' },
    ]);
    expect(pullsAfter(subjects, 308)).toEqual([]);
  });

  it('lists every one before the first build, and refuses a lost one', () => {
    expect(pullsAfter(subjects, 0)).toHaveLength(3);
    expect(() => pullsAfter(subjects, 1)).toThrow('#1 is not on main');
  });
});

describe('builds and lines', () => {
  it('reads build numbers from release versions only', () => {
    expect(buildOf('0.1.260')).toBe(260);
    expect(buildOf('0.0.0')).toBeUndefined();
    expect(buildOf('1.2.3')).toBeUndefined();
  });

  it('picks the builds after the one seen, up to the one running', () => {
    const log = { builds: [entry(8, 80), entry(7, 70), entry(6, 60)] };
    expect(buildsSince(log, 6, 7).map((b) => b.build)).toEqual([7]);
    expect(buildsSince(log, 5, 8).map((b) => b.build)).toEqual([8, 7, 6]);
  });

  it('folds internal changes into one line', () => {
    expect(upkeepLine(entry(1, 1))).toBeUndefined();
    expect(upkeepLine(entry(1, 1, 1))).toBe(
      'Plus one behind-the-scenes improvement.',
    );
    expect(upkeepLine({ ...entry(1, 1, 3), changes: [] })).toBe(
      '3 behind-the-scenes improvements.',
    );
    expect(upkeepLine({ ...entry(1, 1), changes: [] })).toBe(
      'No changes listed.',
    );
  });
});

describe('notesByKind', () => {
  it('lists changes by kind, then the upkeep titles', () => {
    expect(
      notesByKind([
        { number: 5, title: 'Fix the board', body: '## Try it\n1.' },
        {
          number: 6,
          title: 'Comments',
          body: "## What's new\n- New: Comment on a task\n- Improved: Faster",
        },
        { number: 7, title: 'Refactor', body: "## What's new\nNothing." },
      ]),
    ).toEqual([
      '### New',
      '',
      '- Comment on a task. (#6)',
      '',
      '### Improved',
      '',
      '- Faster. (#6)',
      '',
      '### Fixed',
      '',
      '- Fix the board. (#5)',
      '',
      '### Behind the scenes',
      '',
      '- Refactor (#7)',
      '',
    ]);
  });
});

describe('daysOf', () => {
  it('gathers builds by day, newest first, with their changes and upkeep', () => {
    const days = daysOf([
      { ...entry(9, 90, 1), date: '2026-12-11' },
      { ...entry(8, 80), date: '2026-12-11' },
      entry(7, 70, 2),
    ]);
    expect(
      days.map((d) => [d.date, d.builds.map((b) => b.build), d.upkeep]),
    ).toEqual([
      ['2026-12-11', [9, 8], 1],
      ['2026-12-10', [7], 2],
    ]);
    expect(days[0]?.changes.map((c) => c.pr)).toEqual([90, 80]);
  });
});

describe('plainLine', () => {
  it('drops Markdown marks pull requests write', () => {
    expect(plainLine('**History** lists pages; pick one with `/file`.')).toBe(
      'History lists pages; pick one with /file.',
    );
    expect(texts("## What's new\n- Open **Help** with `F1`")).toEqual([
      'Open Help with F1.',
    ]);
  });
});
