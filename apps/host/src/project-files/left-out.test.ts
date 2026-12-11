import { LeftOutRule, leftOutRuleFor } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { LeftOutFolders, withoutLeftOut } from './left-out.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

const FILES = [
  'Game/ProjectSettings/ProjectVersion.txt',
  'Game/Assets/Hero.cs',
  'Game/Assets/Hero.cs.meta',
  'Game/Assets/ThirdParty/Tween/Tween.cs',
  'Game/Library/cache',
  'Game/Logs/run.log',
  'web/node_modules/left-pad/index.js',
];

describe('withoutLeftOut', () => {
  it('leaves out folders and patterns in .gitignore syntax', () => {
    const { files } = withoutLeftOut(FILES, {
      leftOut: ['Game/Assets/ThirdParty/', '*.meta'],
      searched: [],
    });
    expect(files).toEqual([
      'Game/ProjectSettings/ProjectVersion.txt',
      'Game/Assets/Hero.cs',
    ]);
  });

  it('searches a generated folder switched back on, ignoring case', () => {
    const { files, leftOut } = withoutLeftOut(FILES, {
      leftOut: [],
      searched: ['game/library'],
    });
    expect(files).toContain('Game/Library/cache');
    expect(files).not.toContain('Game/Logs/run.log');
    expect(leftOut.generated()).toEqual([
      { within: 'Game/Library', project: 'Unity', searched: true },
      { within: 'Game/Logs', project: 'Unity', searched: false },
      { within: 'web/node_modules', project: 'Node.js', searched: false },
    ]);
  });

  it('still leaves out a generated folder switched back on that a rule names', () => {
    const { files } = withoutLeftOut(FILES, {
      leftOut: ['Library/'],
      searched: ['Game/Library'],
    });
    expect(files).not.toContain('Game/Library/cache');
  });
});

describe('LeftOutFolders.ruleFor', () => {
  it('names the rule that leaves out a folder or one above it', () => {
    const leftOut = new LeftOutFolders({
      leftOut: ['/Game/Assets/', '*.meta'],
      searched: [],
    });
    expect(leftOut.ruleFor('Game/Assets/ThirdParty')).toBe('/Game/Assets/');
    expect(leftOut.ruleFor('Game/Library')).toBeUndefined();
  });
});

describe('leftOutRuleFor', () => {
  it('anchors a folder and escapes what .gitignore reads as a pattern', () => {
    expect(leftOutRuleFor('Library')).toBe('/Library/');
    expect(leftOutRuleFor('Assets/[Old] *')).toBe('/Assets/\\[Old\\] \\*/');
    const rule = leftOutRuleFor('Assets/#1 !ideas?');
    const leftOut = new LeftOutFolders({ leftOut: [rule], searched: [] });
    expect(leftOut.leavesOutFolder('Assets/#1 !ideas?')).toBe(true);
    expect(leftOut.leavesOutFolder('Assets/#1 !ideasX')).toBe(false);
    expect(leftOut.leavesOutFolder('Other/Assets/#1 !ideas?')).toBe(false);
  });
});

describe('LeftOutRule', () => {
  it('refuses rules with so many * that matching them could hang', () => {
    expect(LeftOutRule.safeParse('**/Generated/**').success).toBe(true);
    expect(LeftOutRule.safeParse('**/a/**/a/**/b').success).toBe(false);
  });

  it('matches the longest rule it takes against a deep path in a moment', () => {
    const rule = LeftOutRule.parse('**/a/**/b');
    const path = `${'a/'.repeat(120)}c.txt`;
    // A new set each time: it remembers the paths it matched.
    expect(
      typicalMs(() => {
        new LeftOutFolders({ leftOut: [rule], searched: [] }).leavesOut(path);
      }),
    ).toBeLessThan(1000);
  });
});
