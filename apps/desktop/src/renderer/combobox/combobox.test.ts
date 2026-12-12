// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { makeCombobox, showComboboxOpen } from './combobox.ts';

describe('combobox fields', () => {
  it('makes a one-line field a combobox that says whether its list shows', () => {
    const field = document.createElement('input');
    makeCombobox(field, 'hits');
    expect(field.getAttribute('role')).toBe('combobox');
    expect(field.getAttribute('aria-autocomplete')).toBe('list');
    expect(field.getAttribute('aria-controls')).toBe('hits');
    expect(field.getAttribute('aria-expanded')).toBe('false');
    showComboboxOpen(field, true);
    expect(field.getAttribute('aria-expanded')).toBe('true');
  });

  it('starts open when asked', () => {
    const field = document.createElement('input');
    makeCombobox(field, 'hits', true);
    expect(field.getAttribute('aria-expanded')).toBe('true');
  });

  // A textarea takes no role, and a textbox may not say it is expanded
  // (axe's aria-allowed-attr and aria-allowed-role).
  it('leaves a textarea a textbox that suggests from its list', () => {
    const field = document.createElement('textarea');
    makeCombobox(field, 'hits', true);
    expect(field.hasAttribute('role')).toBe(false);
    expect(field.getAttribute('aria-autocomplete')).toBe('list');
    expect(field.getAttribute('aria-controls')).toBe('hits');
    expect(field.hasAttribute('aria-expanded')).toBe(false);
    showComboboxOpen(field, true);
    expect(field.hasAttribute('aria-expanded')).toBe(false);
  });
});
