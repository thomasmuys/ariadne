// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTestPicker,
  nodeViewStops,
  type TestPicker,
} from './test-picker.ts';
import { WebEmbed } from './web-embed.ts';

const ITCH = 'https://thomas.itch.io/labyrinth';
let editor: Editor | undefined;

afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.replaceChildren();
});

function embedIn(
  attrs: Record<string, unknown> = { url: ITCH, height: 480 },
  openWebPage?: (url: string) => void,
) {
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [
      StarterKit,
      WebEmbed.configure({ openWebPage, createPicker: createTestPicker }),
    ],
    content: {
      type: 'doc',
      content: [{ type: 'webEmbed', attrs }, { type: 'paragraph' }],
    },
  });
  const dom = element.querySelector<HTMLElement>('.web-embed')!;
  const parts = {
    dom,
    editor,
    view: () => dom.querySelector<HTMLElement>('webview'),
    size: dom.querySelector('.web-embed-size') as TestPicker,
    card: dom.querySelector<HTMLButtonElement>('.web-embed-fallback')!,
    button: (text: string) =>
      [...dom.querySelectorAll('button')].find(
        (button) => button.textContent === text,
      )!,
  };
  return parts;
}

const heightOf = (editor: Editor) =>
  editor.state.doc.firstChild?.attrs.height as unknown;

/** What a webview sends when its page fails to load. */
function failLoad(view: HTMLElement, fields: Record<string, unknown>): void {
  view.dispatchEvent(Object.assign(new Event('did-fail-load'), fields));
}

describe('WebEmbed', () => {
  it('shows the page in a view of its own, in the web embeds’ session', () => {
    const { dom, view } = embedIn();
    expect(dom.querySelector('.web-embed-site')?.textContent).toBe(
      'thomas.itch.io',
    );
    expect(view()?.getAttribute('partition')).toBe('persist:web-embeds');
    expect(view()?.getAttribute('src')).toBe(ITCH);
    expect(view()?.style.height).toBe('480px');
    expect(view()?.getAttribute('aria-label')).toBe('thomas.itch.io, web page');
  });

  it('saves the height picked, as one step undo takes back', () => {
    const { size, view, editor } = embedIn();
    expect(size.choices.map((choice) => choice.text)).toEqual([
      'Small',
      'Medium',
      'Large',
      'Tall',
    ]);
    expect(size.value).toBe('480');
    const shown = view();
    size.pick('960');
    expect(heightOf(editor)).toBe(960);
    // The same page goes on running, just taller.
    expect(view()).toBe(shown);
    expect(shown?.style.height).toBe('960px');
  });

  it('lists a height none of the sizes has, such as one an agent wrote', () => {
    const { size } = embedIn({ url: ITCH, height: 600 });
    expect(size.value).toBe('600');
    expect(size.choices.find((choice) => choice.value === '600')?.text).toBe(
      '600 px',
    );
  });

  it('keeps the height in a page that cannot change', () => {
    const { size, editor } = embedIn();
    editor.setEditable(false);
    size.pick('320');
    expect(heightOf(editor)).toBe(480);
    expect(size.value).toBe('480');
    expect(size.disabled).toBe(true);
  });

  it('opens the address in a tab with one click', () => {
    const openWebPage = vi.fn();
    const { button } = embedIn(undefined, openWebPage);
    button('Open in tab').click();
    expect(openWebPage).toHaveBeenCalledWith(ITCH);
  });

  it('offers no tab without the app', () => {
    expect(embedIn().button('Open in tab').hidden).toBe(true);
  });

  it('falls back to a link card when the page cannot load', () => {
    const openWebPage = vi.fn();
    const { view, card } = embedIn(undefined, openWebPage);
    expect(card.hidden).toBe(true);
    failLoad(view()!, {
      errorCode: -105,
      errorDescription: 'ERR_NAME_NOT_RESOLVED',
      isMainFrame: true,
    });
    expect(view()).toBeNull();
    expect(card.hidden).toBe(false);
    expect(card.textContent).toContain("thomas.itch.io can't be shown here");
    expect(card.textContent).toContain('ERR_NAME_NOT_RESOLVED');
    expect(card.closest('[role="status"]')).not.toBeNull();
    card.click();
    expect(openWebPage).toHaveBeenCalledWith(ITCH);
  });

  it('keeps the page for a stopped load or a frame inside it that failed', () => {
    const { view, card } = embedIn();
    failLoad(view()!, { errorCode: -3, isMainFrame: true });
    failLoad(view()!, { errorCode: -105, isMainFrame: false });
    expect(view()).not.toBeNull();
    expect(card.hidden).toBe(true);
  });

  it('falls back when the page crashes, and reload tries again in a fresh view', () => {
    const { view, card, button } = embedIn();
    const first = view()!;
    first.dispatchEvent(new Event('render-process-gone'));
    expect(card.hidden).toBe(false);
    button('Reload').click();
    expect(card.hidden).toBe(true);
    expect(view()).not.toBe(first);
    expect(view()?.getAttribute('src')).toBe(ITCH);
    // A late event from the old view changes nothing.
    first.dispatchEvent(new Event('render-process-gone'));
    expect(card.hidden).toBe(true);
  });

  it('stops the page while the view around it is hidden, and loads it again on return', () => {
    const watchers: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          watchers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const { dom, view } = embedIn();
      const first = view();
      let rects = 0;
      vi.spyOn(dom, 'getClientRects').mockImplementation(
        () => ({ length: rects }) as DOMRectList,
      );
      watchers.forEach((watch) => watch());
      expect(view()).toBeNull();
      rects = 1;
      watchers.forEach((watch) => watch());
      expect(view()).not.toBe(first);
      expect(view()?.getAttribute('src')).toBe(ITCH);
      // Scrolled away but shown: it keeps running.
      const running = view();
      watchers.forEach((watch) => watch());
      expect(view()).toBe(running);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('names each control after its site', () => {
    const { size, button } = embedIn();
    expect(button('Reload').getAttribute('aria-label')).toBe(
      'Reload, thomas.itch.io',
    );
    expect(size.getAttribute('aria-label')).toBe('Height of thomas.itch.io');
  });

  it('leaves the size menu alone while the user is in it', () => {
    const { size, editor } = embedIn();
    size.focus();
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(0, undefined, { url: ITCH, height: 960 }),
    );
    expect(size.value).toBe('480');
    size.blur();
    expect(size.value).toBe('960');
  });

  it('keeps its size menu’s list out of the editor', () => {
    const { dom, size, view } = embedIn();
    const shown = view();
    const option = size.openMenu();
    const press = new MouseEvent('mousedown', { bubbles: true });
    option.dispatchEvent(press);
    expect(nodeViewStops(dom, press)).toBe(true);
    expect(view()).toBe(shown);
  });

  it('turns the size menu off and on with the page', () => {
    const { size, editor } = embedIn();
    expect(size.disabled).toBe(false);
    editor.setEditable(false);
    expect(size.disabled).toBe(true);
    editor.setEditable(true);
    expect(size.disabled).toBe(false);
  });

  it('loads afresh only when the address changes', () => {
    const { view, editor } = embedIn();
    const first = view();
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, 'x');
    expect(view()).toBe(first);
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(0, undefined, {
        url: 'https://itch.io/',
        height: 480,
      }),
    );
    expect(view()).not.toBe(first);
    expect(view()?.getAttribute('src')).toBe('https://itch.io/');
  });

  it('loads nothing for an address that is not a web page', () => {
    const { dom } = embedIn({ url: 'file:///etc/passwd', height: 480 });
    expect(dom.classList.contains('missing')).toBe(true);
    expect(dom.querySelector('webview')).toBeNull();
  });

  it('copies and pastes as itself', () => {
    const { editor } = embedIn({ url: ITCH, height: 720 });
    const html = editor.getHTML();
    expect(html).toContain(
      'data-web-embed="ariadne:web?height=720&amp;url=https%3A%2F%2Fthomas.itch.io%2Flabyrinth"',
    );
    editor.commands.setContent(html);
    expect(editor.state.doc.firstChild?.attrs).toEqual({
      url: ITCH,
      height: 720,
    });
    editor.commands.setContent(
      '<div data-web-embed="ariadne:web?url=file%3A%2F%2F%2Fetc%2Fpasswd">x</div>',
    );
    expect(editor.state.doc.firstChild?.type.name).not.toBe('webEmbed');
  });
});
