import { describe, expect, it } from 'vitest';
import {
  buildOf,
  buildsSince,
  entryFor,
  mergeChangelogs,
  parseChangelog,
  plainLine,
  pullsAfter,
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

  it('lists each pull request once, in a build after the one before', () => {
    const prs = changelog.builds.flatMap((b) => b.changes.map((c) => c.pr));
    expect(new Set(prs).size).toBe(prs.length);
    for (const b of changelog.builds) {
      expect(b.changes.length + b.upkeep).toBeGreaterThan(0);
      for (const change of b.changes) expect(change.text).toMatch(/\.$/);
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
    expect(whatsNewLines(body)).toEqual([
      'Pages open faster.',
      'Tasks keep their order.',
    ]);
  });

  it('tells a missing section from one that says nothing changed', () => {
    expect(whatsNewLines('## Try it\n1. Open it.')).toBeUndefined();
    expect(whatsNewLines('## What’s new\nNothing a user sees.')).toEqual([]);
    expect(whatsNewLines("## what's new\n- None\n")).toEqual([]);
  });

  it('keeps real lines that start with Nothing', () => {
    expect(
      whatsNewLines(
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
    expect(whatsNewLines(body)).toEqual(['Faster pages.', 'Kept order.']);
  });

  it('caps what it takes from an untrusted body', () => {
    const many = Array.from({ length: 50 }, (_, i) => `- Line ${i}`);
    const lines = whatsNewLines(
      ["## What's new", 'x'.repeat(1000), ...many].join('\n'),
    )!;
    expect(lines).toHaveLength(10);
    expect(lines[0]).toHaveLength(200);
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
        { pr: 601, text: 'Show an update size.' },
        { pr: 603, text: 'One.' },
        { pr: 603, text: 'Two.' },
        { pr: 604, text: 'Unread body.' },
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

describe('plainLine', () => {
  it('drops Markdown marks pull requests write', () => {
    expect(plainLine('**History** lists pages; pick one with `/file`.')).toBe(
      'History lists pages; pick one with /file.',
    );
    expect(whatsNewLines("## What's new\n- Open **Help** with `F1`")).toEqual([
      'Open Help with F1.',
    ]);
  });
});
