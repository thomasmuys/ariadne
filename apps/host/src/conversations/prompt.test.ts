import { describe, expect, it } from 'vitest';
import { systemPrompt } from './prompt.ts';

// These pin the prompt's wording on purpose: each line is a behaviour.
describe('the assistant’s system prompt', () => {
  const prompt = systemPrompt(new Date('2026-12-12T09:00:00Z'));
  const paragraph = (start: string) =>
    prompt.split('\n\n').find((line) => line.startsWith(start)) ?? '';

  it('looks things up for the workspace, and writes new text straight away', () => {
    expect(prompt).not.toContain(
      'Look things up with the Ariadne tools before you answer',
    );
    expect(paragraph('When the user asks about the workspace')).toContain(
      'look things up with the Ariadne tools first',
    );
    expect(
      paragraph('When the user asks you to write something new'),
    ).toContain(
      'write it straight away without searching first. If it may draw on the workspace, look first.',
    );
  });

  it('uses the new project id for pages and tasks in the same reply', () => {
    const setup = paragraph('Create, edit or reorder projects only when asked');
    expect(setup).toContain('use create_project first');
    expect(setup).toContain(
      'pass its returned id as project to create_page and create_task',
    );
    expect(setup).toContain('Only the user can link a folder');
  });

  it('writes any new page text in one call and links to it instead of repeating it', () => {
    const pages = paragraph('Create or change pages and tasks only');
    expect(pages).toContain('give create_page all of it as its markdown');
    expect(pages).toContain('instead of repeating its text');
  });
});
