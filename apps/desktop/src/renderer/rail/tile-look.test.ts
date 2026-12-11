import type { Project } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  colorFromName,
  railSections,
  tileColor,
  tileText,
} from './tile-look.ts';

const project = (name: string, fields: Partial<Project> = {}): Project => ({
  id: name,
  name,
  icon: '',
  color: null,
  pinned: false,
  position: 0,
  folders: [],
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt: null,
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
  ...fields,
});

describe('colorFromName', () => {
  it('gives a name the same colour every time, whatever its case or spaces', () => {
    expect(colorFromName('Loom')).toBe(colorFromName(' loom '));
    expect(colorFromName('Loom')).toBe(colorFromName('LOOM'));
  });

  it('spreads names over the colours, never grey', () => {
    const names = Array.from({ length: 200 }, (_, i) => `Project ${i}`);
    const colors = new Set(names.map(colorFromName));
    expect(colors.size).toBe(8);
    expect(colors.has('gray')).toBe(false);
  });
});

describe('tileColor', () => {
  it('takes the chosen colour over the one from the name', () => {
    expect(tileColor(project('Loom', { color: 'gray' }))).toBe('gray');
    expect(tileColor(project('Loom'))).toBe(colorFromName('Loom'));
  });
});

describe('tileText', () => {
  it('shows the icon, or the first letter in upper case', () => {
    expect(tileText(project('loom', { icon: '🧵' }))).toBe('🧵');
    expect(tileText(project(' weave'))).toBe('W');
  });

  it('shows only the first character of a longer icon typed before the picker', () => {
    expect(tileText(project('Quest', { icon: 'RPG' }))).toBe('R');
    expect(tileText(project('Quest', { icon: '🎮🎲' }))).toBe('🎮');
  });

  it('keeps a first character whole: an accent, or an emoji in the name', () => {
    expect(tileText(project('étoile'))).toBe('É');
    expect(tileText(project('👩‍💻 Studio'))).toBe('👩‍💻');
  });
});

describe('railSections', () => {
  it('lists pinned projects first, each list in rail order', () => {
    const { pinned, others } = railSections([
      project('C', { position: 2, pinned: true }),
      project('A', { position: 0 }),
      project('B', { position: 1, pinned: true }),
      project('D', { position: 3 }),
    ]);
    expect(pinned.map((p) => p.name)).toEqual(['B', 'C']);
    expect(others.map((p) => p.name)).toEqual(['A', 'D']);
  });
});
