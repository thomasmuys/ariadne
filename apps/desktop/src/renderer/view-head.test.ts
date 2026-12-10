// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  createPanelHead,
  keepOnOneLine,
  oneLine,
  showSaveState,
} from './view-head.ts';

describe('oneLine', () => {
  it('turns each run of line breaks into one space', () => {
    expect(oneLine('Level\r\n\r\nideas\u2028for\u2029caves\nnow')).toBe(
      'Level ideas for caves now',
    );
  });

  it('leaves a title without line breaks as it is', () => {
    expect(oneLine('Combat  design')).toBe('Combat  design');
  });
});

describe('keepOnOneLine', () => {
  it('cleans a pasted title before other input listeners read it', () => {
    const field = document.createElement('textarea');
    document.body.append(field);
    const seen: string[] = [];
    field.addEventListener('input', () => seen.push(field.value));
    keepOnOneLine(field);
    field.value = 'Cave\nlevels';
    field.setSelectionRange(11, 11);
    field.dispatchEvent(new Event('input'));
    expect(seen).toEqual(['Cave levels']);
    expect(field.selectionStart).toBe(11);
    field.remove();
  });

  it('keeps the caret after a paste in the middle', () => {
    const field = document.createElement('textarea');
    keepOnOneLine(field);
    // "Cave " + pasted "big\n\nfat" + " levels", caret after the paste.
    field.value = 'Cave big\n\nfat levels';
    field.setSelectionRange(13, 13);
    field.dispatchEvent(new Event('input'));
    expect(field.value).toBe('Cave big fat levels');
    expect(field.selectionStart).toBe(12);
  });
});

describe('showSaveState', () => {
  it('shows the word and marks the state for the dot', () => {
    const element = document.createElement('span');
    showSaveState(element, 'saving');
    expect(element.textContent).toBe('Saving…');
    expect(element.dataset.state).toBe('saving');
    showSaveState(element, 'failed');
    expect(element.textContent).toBe('Not saved yet, will retry');
  });
});

describe('createPanelHead', () => {
  it('names its close button with words, in its tooltip too', () => {
    let closed = 0;
    const panel = document.createElement('aside');
    panel.id = 'comments';
    const head = createPanelHead(panel, 'Comments', 'Close comments', () => {
      closed++;
    });
    const close = head.element.querySelector('button')!;
    expect(head.title.tagName).toBe('H2');
    expect(panel.getAttribute('aria-labelledby')).toBe(head.title.id);
    expect(head.title.textContent).toBe('Comments');
    expect(close.getAttribute('aria-label')).toBe('Close comments');
    expect(close.title).toBe('Close comments');
    close.click();
    expect(closed).toBe(1);
  });
});
