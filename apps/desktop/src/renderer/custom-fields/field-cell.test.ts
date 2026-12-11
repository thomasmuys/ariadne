// @vitest-environment happy-dom
import type { CustomField } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPicker } from '../picker/picker.ts';
import { task } from '../tasks-test-setup.ts';
import { fieldCell, fieldText } from './field-cell.ts';
import type { FieldInputs } from './field-input.ts';

const UNITY = '00000000-0000-4000-d000-000000000001';
const field = (type: CustomField['type'], name = 'Engine'): CustomField => ({
  id: `00000000-0000-4000-b000-00000000000${type.length}`,
  projectId: '00000000-0000-4000-c000-000000000001',
  name,
  type,
  choices: type === 'choice' ? [{ id: UNITY, name: 'Unity' }] : [],
});

/** Inputs that make a menu for a choice and an input otherwise. */
function inputs(typing = false) {
  const made = vi.fn((_task, f: CustomField) => {
    const control =
      f.type === 'choice'
        ? createPicker({ choices: [{ value: UNITY, text: 'Unity' }] })
        : document.createElement('input');
    control.classList.add('task-field-value');
    return control;
  });
  return Object.assign(made, { typing: () => typing }) as typeof made &
    FieldInputs;
}

afterEach(() => document.body.replaceChildren());

describe('fieldText', () => {
  it('shows each kind of value as its control would', () => {
    expect(fieldText(field('choice'), UNITY)).toBe('Unity');
    expect(fieldText(field('choice'), 'gone')).toBe('');
    expect(fieldText(field('number'), 2.5)).toBe('2.5');
    expect(fieldText(field('text'), 'Notes')).toBe('Notes');
    expect(fieldText(field('text'), undefined)).toBe('');
    expect(fieldText(field('date'), '2026-12-09')).toBe(
      new Date(Date.UTC(2026, 11, 9)).toLocaleDateString(undefined, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: 'UTC',
      }),
    );
  });
});

describe('fieldCell', () => {
  it('draws plain text and makes the control when focused', () => {
    const made = inputs();
    const f = field('number', 'Points');
    const t = { ...task('Port', 'todo', 0), fieldValues: { [f.id]: 3 } };
    const td = document.createElement('td');
    td.append(fieldCell(made, t, f));
    document.body.append(td);
    const cell = td.querySelector<HTMLButtonElement>('.task-field-cell')!;
    expect(cell.textContent).toBe('3');
    expect(cell.getAttribute('aria-label')).toBe(`${t.key} Points: 3`);
    expect(cell.dataset.focusKey).toBe(`${t.id}:field:${f.id}`);
    expect(made).not.toHaveBeenCalled();

    cell.focus();
    expect(made).toHaveBeenCalledOnce();
    expect(td.querySelector('.task-field-cell')).toBeNull();
    expect(document.activeElement).toBe(td.querySelector('input'));
  });

  it('opens a choice menu when pressed', () => {
    const t = task('Port', 'todo', 0);
    const td = document.createElement('td');
    td.append(fieldCell(inputs(), t, field('choice')));
    document.body.append(td);
    const cell = td.querySelector<HTMLButtonElement>('.task-field-cell')!;
    expect(cell.dataset.empty).toBe('true');
    expect(cell.getAttribute('aria-label')).toBe(`${t.key} Engine: empty`);
    cell.dispatchEvent(
      new PointerEvent('pointerdown', { button: 0, cancelable: true }),
    );
    const picker = td.querySelector<HTMLElement>('.picker')!;
    expect(document.activeElement).toBe(picker);
    expect(picker.getAttribute('aria-expanded')).toBe('true');
  });

  it('becomes the control on a click that comes without focus', () => {
    const t = task('Port', 'todo', 0);
    const td = document.createElement('td');
    td.append(fieldCell(inputs(), t, field('choice')));
    document.body.append(td);
    td.querySelector<HTMLButtonElement>('.task-field-cell')!.click();
    const picker = td.querySelector<HTMLElement>('.picker')!;
    expect(document.activeElement).toBe(picker);
    expect(picker.getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps the control while a typed value waits to be stored', () => {
    const made = inputs(true);
    const cell = fieldCell(made, task('Port', 'todo', 0), field('text'));
    expect(cell.tagName).toBe('INPUT');
    expect(made).toHaveBeenCalledOnce();
  });
});
