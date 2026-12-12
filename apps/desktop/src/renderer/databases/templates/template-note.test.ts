// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { createTemplateNote } from './template-note.ts';

const page = (title: string, more: Partial<Page> = {}): Page => ({
  id: '10000000-0000-4000-8000-000000000001',
  parentId: null,
  title,
  icon: '',
  position: 0,
  isTemplate: false,
  isDatabase: false,
  projectId: null,
  updatedAt: '2026-12-12T08:00:00.000Z',
  ...more,
});

describe('the row template note', () => {
  it('says whose template a page is, and only for a template', () => {
    const block = document.createElement('section');
    document.body.replaceChildren(block);
    const note = createTemplateNote(block);
    const bugs = page('Bugs', { isDatabase: true });
    const shown = () =>
      document.querySelector<HTMLElement>('.row-template-note')!;

    note.show(page('Crash', { isTemplate: true }), bugs);
    expect(shown().hidden).toBe(false);
    expect(shown().textContent).toContain('A row template of Bugs');

    note.show(page('Login fails'), bugs);
    expect(shown().hidden).toBe(true);
    note.show(page('Notes', { isTemplate: true }), undefined);
    expect(shown().hidden).toBe(true);
  });
});
