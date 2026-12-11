import { describe, expect, it } from 'vitest';
import type { SettingsSection } from './settings-section.ts';
import { findSettings, matchSpans, searchWords } from './settings-search.ts';

const mount = () => undefined;

const SECTIONS: SettingsSection[] = [
  {
    id: 'appearance',
    label: 'Appearance',
    group: 'General',
    keywords: ['theme'],
    settings: [
      {
        label: 'Theme',
        help: 'Follow system, Light or Dark.',
        keywords: ['colour'],
        anchor: 'theme-select',
      },
    ],
    mount,
  },
  {
    id: 'browser',
    label: 'Browser',
    group: 'Apps',
    description: 'Where downloads are saved, cookies and more.',
    settings: [
      {
        label: 'Downloads folder',
        help: 'Where the browser saves downloads.',
        anchor: 'browser-downloads-folder',
      },
      {
        label: 'Clear agents’ sign-ins',
        help: 'Signs agents out of every site.',
        keywords: ['cookies'],
        anchor: 'browser-clear',
      },
      { label: 'Default browser', anchor: 'browser-default' },
    ],
    mount,
  },
];

const titles = (query: string) =>
  findSettings(SECTIONS, query).map((hit) => `${hit.where} › ${hit.title}`);

describe('searchWords', () => {
  it('folds case and apostrophes, drops repeats and caps the words', () => {
    expect(searchWords('  Agents’  agents’ SIGN ')).toEqual([
      "agents'",
      'sign',
    ]);
    expect(searchWords('a b c d e f g h i j')).toHaveLength(8);
    expect(searchWords('x'.repeat(500))[0]).toHaveLength(100);
    expect(searchWords('   ')).toEqual([]);
  });
});

describe('findSettings', () => {
  it('finds nothing for an empty search', () => {
    expect(findSettings(SECTIONS, '  ')).toEqual([]);
  });

  it('finds settings by label first, then by help text, then by keywords', () => {
    expect(titles('download')).toEqual([
      'Browser › Downloads folder',
      'Apps › Browser',
    ]);
    // A setting found by a keyword still comes before a section's summary.
    expect(titles('cookies')).toEqual([
      'Browser › Clear agents’ sign-ins',
      'Apps › Browser',
    ]);
    expect(titles('dark')).toEqual(['Appearance › Theme']);
    expect(titles('colour')).toEqual(['Appearance › Theme']);
  });

  it('needs every word, and finds a setting by its section’s name too', () => {
    expect(titles('browser folder')).toEqual(['Browser › Downloads folder']);
    expect(titles('theme folder')).toEqual([]);
  });

  it('matches a typed apostrophe to a curly one', () => {
    expect(titles("agents' sign")).toEqual([
      'Browser › Clear agents’ sign-ins',
    ]);
  });

  it('finds sections by their own label, description and keywords', () => {
    expect(titles('appearance')).toEqual([
      'General › Appearance',
      'Appearance › Theme',
    ]);
  });

  it('leaves out settings that are not there now', () => {
    const hits = findSettings(
      SECTIONS,
      'default',
      (hit) => hit.setting?.anchor !== 'browser-default',
    );
    expect(hits).toEqual([]);
  });
});

describe('matchSpans', () => {
  it('marks every match of each word, merging ones that overlap', () => {
    expect(matchSpans('Downloads folder', ['down', 'load', 'old'])).toEqual([
      [0, 8],
      [11, 14],
    ]);
    expect(matchSpans('aaa', ['a'])).toEqual([[0, 3]]);
  });

  it('marks nothing when folding would shift the text', () => {
    expect(matchSpans('İstanbul', ['stan'])).toEqual([]);
  });
});
