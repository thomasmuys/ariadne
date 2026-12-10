// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { openLinksOnClick } from './link-clicks.ts';

afterEach(() => {
  document.body.replaceChildren();
});

function setUp(html: string) {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.append(root);
  const opened: string[] = [];
  openLinksOnClick(root, (url) => opened.push(url));
  const click = (selector: string, init: MouseEventInit = {}) => {
    const target = root.querySelector(selector)!;
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { root, opened, click };
}

const mod = navigator.platform.startsWith('Mac')
  ? { metaKey: true }
  : { ctrlKey: true };

describe('web links clicked in an editor', () => {
  it('open on Ctrl+click, and a plain click only places the cursor', () => {
    const t = setUp('<p><a href="https://example.com/a">a</a></p>');
    expect(t.click('a')).toBe(true);
    expect(t.opened).toEqual([]);
    t.click('a', mod);
    expect(t.opened).toEqual(['https://example.com/a']);
  });

  it('open a link card on a click once it is selected', () => {
    const t = setUp(
      '<a class="link-card" href="https://example.com/card">card</a>',
    );
    t.click('a');
    expect(t.opened).toEqual([]);
    t.root.querySelector('a')!.classList.add('ProseMirror-selectednode');
    t.click('a');
    expect(t.opened).toEqual(['https://example.com/card']);
  });

  it('never open other kinds of link', () => {
    const t = setUp('<a href="mailto:a@example.com">mail</a>');
    expect(t.click('a', mod)).toBe(true);
    expect(t.opened).toEqual([]);
  });
});
