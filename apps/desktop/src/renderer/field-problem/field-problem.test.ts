// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { showFieldProblem } from './field-problem.ts';

describe('showing what is wrong with a field', () => {
  afterEach(() => document.body.replaceChildren());

  const field = () => {
    const input = document.createElement('input');
    input.setAttribute('aria-describedby', 'hint');
    document.body.append(input, document.createElement('button'));
    return input;
  };
  const words = (input: HTMLElement) =>
    input.nextElementSibling?.classList.contains('field-problem')
      ? input.nextElementSibling.textContent
      : undefined;

  it('puts the words right after the field and marks it invalid', () => {
    const input = field();
    showFieldProblem(input, 'Type a time.');
    const line = input.nextElementSibling as HTMLElement;
    expect(words(input)).toBe('Type a time.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(`hint ${line.id}`);
    expect(line.getAttribute('aria-live')).toBe('polite');
  });

  it('changes the words in place when shown again', () => {
    const input = field();
    showFieldProblem(input, 'Type a time.');
    showFieldProblem(input, 'Pick a time from now on.');
    expect(document.querySelectorAll('.field-problem')).toHaveLength(1);
    expect(words(input)).toBe('Pick a time from now on.');
    expect(input.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2);
  });

  it('takes the words and the mark away once fixed, keeping other descriptions', () => {
    const input = field();
    showFieldProblem(input, 'Type a time.');
    showFieldProblem(input, '');
    expect(document.querySelector('.field-problem')).toBeNull();
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.getAttribute('aria-describedby')).toBe('hint');
    showFieldProblem(input, '');
    expect(input.getAttribute('aria-describedby')).toBe('hint');
  });

  it('puts the words after a label around the field, not in its name', () => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    label.append('From ', input);
    document.body.append(label);
    showFieldProblem(input, 'Type a time.');
    expect(label.textContent).toBe('From ');
    expect(label.nextElementSibling?.textContent).toBe('Type a time.');
  });

  it('gives each field its own words', () => {
    const one = field();
    const two = field();
    showFieldProblem(one, 'One');
    showFieldProblem(two, 'Two');
    expect([words(one), words(two)]).toEqual(['One', 'Two']);
    showFieldProblem(one, '');
    expect(words(two)).toBe('Two');
  });
});
