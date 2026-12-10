import {
  WEB_EMBED_PARTITION,
  WEB_EMBED_SIZES,
  webEmbedSite,
  type WebEmbed,
} from '@ariadne/contracts';
import type { CreatePicker, EditorPicker } from './editor-options.ts';

/** What one web embed on screen needs from the editor and the app. */
export interface WebEmbedViewOptions {
  /** Opens the address in a browser tab. Without it, no button. */
  openWebPage: ((url: string) => void) | undefined;
  /** Saves a new height in the page; false when the page can't change. */
  setHeight: (height: number) => boolean;
  /** Whether the page can change now, so the size menu is on. */
  editable: () => boolean;
  /** Makes the size menu. Without it, no menu. */
  createPicker: CreatePicker | undefined;
}

/** Chromium's code for a load that was stopped on purpose, not one that failed. */
const ABORTED = -3;

/**
 * One web embed: a header with the site, its size and buttons, and the page
 * itself in a view of its own (an Electron `webview`), in the web embeds'
 * session. The desktop app locks that view down as it attaches. When the
 * page can't load, a card with the address takes its place.
 */
export function createWebEmbedView(
  embed: WebEmbed,
  options: WebEmbedViewOptions,
) {
  const dom = document.createElement('div');
  dom.className = 'web-embed';
  dom.contentEditable = 'false';
  const head = document.createElement('div');
  head.className = 'web-embed-head';
  const site = document.createElement('span');
  site.className = 'web-embed-site';
  const size = options.createPicker?.({
    className: 'field small web-embed-size',
    label: 'Height',
  });
  const open = button('Open in tab');
  open.hidden = !options.openWebPage;
  const reload = button('Reload');
  head.append(...[site, size, open, reload].filter((part) => !!part));
  const fallback = fallbackCard(options.openWebPage);
  dom.append(head, fallback.dom);

  let shown = embed;
  let frame: HTMLElement | undefined;
  /** The page was stopped while hidden, and loads again when it shows. */
  let asleep = false;

  /** A fresh view: one that went to an error page may not load again. */
  function load(): void {
    asleep = false;
    frame?.remove();
    fallback.hide();
    const view = createFrame(shown, (reason) => {
      // A late event from a view that was replaced meanwhile.
      if (frame !== view) return;
      view.remove();
      frame = undefined;
      fallback.show(shown.url, reason);
    });
    frame = view;
    dom.append(view);
  }

  function draw(): void {
    const name = webEmbedSite(shown.url);
    site.textContent = name;
    site.title = shown.url;
    // With two embeds on a page, each control says which site it is for.
    open.setAttribute('aria-label', `Open in tab, ${name}`);
    reload.setAttribute('aria-label', `Reload, ${name}`);
    if (size) {
      size.setAttribute('aria-label', `Height of ${name}`);
      // Not while the user is choosing: a change from elsewhere waits for blur.
      if (document.activeElement !== size) showSize(size, shown.height);
      size.disabled = !options.editable();
    }
    if (frame) frame.style.height = `${shown.height}px`;
  }

  /**
   * Stops the page while another view hides this one (it would go on playing
   * sound and using the processor unseen), and loads it again on return. A
   * page merely scrolled away keeps running.
   */
  function followVisibility(): void {
    const hidden = dom.isConnected && dom.getClientRects().length === 0;
    if (hidden && frame) {
      frame.remove();
      frame = undefined;
      asleep = true;
    } else if (!hidden && asleep) {
      load();
    }
  }
  const watcher =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(followVisibility);
  watcher?.observe(dom);

  open.addEventListener('click', () => options.openWebPage?.(shown.url));
  size?.addEventListener('change', () => {
    // A page that can't change keeps the height it has, shown at once.
    if (!options.setHeight(Number(size.value))) showSize(size, shown.height);
  });
  size?.addEventListener('blur', draw);
  reload.addEventListener('click', load);
  draw();
  load();

  return {
    dom,
    /** Follows the page turning read-only or editable. */
    followEditable(): void {
      if (size) size.disabled = !options.editable();
    },
    /** Shows a changed embed; loads it afresh only when the address changed. */
    update(next: WebEmbed): void {
      const moved = next.url !== shown.url;
      shown = next;
      draw();
      if (moved) load();
    },
    destroy(): void {
      watcher?.disconnect();
      frame?.remove();
      frame = undefined;
    },
  };
}

function button(text: string): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'quiet small';
  element.textContent = text;
  return element;
}

/** The view the page runs in, which calls `failed` when it can't show it. */
function createFrame(
  embed: WebEmbed,
  failed: (reason: string) => void,
): HTMLElement {
  const view = document.createElement('webview');
  view.className = 'web-embed-frame';
  view.setAttribute('role', 'group');
  // The page inside has no name of its own: name the view around it.
  view.setAttribute('aria-label', `${webEmbedSite(embed.url)}, web page`);
  view.setAttribute('partition', WEB_EMBED_PARTITION);
  view.style.height = `${embed.height}px`;
  view.addEventListener('did-fail-load', (event) => {
    const { errorCode, errorDescription, isMainFrame } = event as Event & {
      errorCode?: unknown;
      errorDescription?: unknown;
      isMainFrame?: unknown;
    };
    if (isMainFrame !== true || errorCode === ABORTED) return;
    failed(
      typeof errorDescription === 'string' && errorDescription
        ? `The page did not load (${errorDescription}).`
        : 'The page did not load.',
    );
  });
  view.addEventListener('render-process-gone', () =>
    failed('The page stopped.'),
  );
  view.setAttribute('src', embed.url);
  return view;
}

/**
 * The link card shown in the page's place when it can't load. A click opens
 * the address in a tab, where the user sees what went wrong.
 */
function fallbackCard(openWebPage: ((url: string) => void) | undefined) {
  // A status region, so screen readers hear when the card takes over.
  const dom = span('web-embed-status');
  dom.setAttribute('role', 'status');
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'link-card web-embed-fallback';
  card.hidden = true;
  card.disabled = !openWebPage;
  const text = span('link-card-text');
  const title = span('link-card-title');
  const reason = span('link-card-description');
  const address = span('link-card-site');
  text.append(title, reason, address);
  card.append(text);
  dom.append(card);
  let shown = '';
  card.addEventListener('click', () => openWebPage?.(shown));
  return {
    dom,
    show(url: string, why: string): void {
      shown = url;
      title.textContent = `${webEmbedSite(url)} can't be shown here`;
      reason.textContent = `${why} Open it in a tab, or reload to try again.`;
      address.textContent = url;
      card.hidden = false;
    },
    hide(): void {
      card.hidden = true;
    },
  };
}

function span(className: string): HTMLSpanElement {
  const element = document.createElement('span');
  element.className = className;
  return element;
}

/** Lists the sizes, and the height itself when it is none of them. */
function showSize(picker: EditorPicker, height: number): void {
  const sizes: { label: string; height: number }[] = [...WEB_EMBED_SIZES];
  if (!sizes.some((size) => size.height === height)) {
    sizes.push({ label: `${height} px`, height });
    sizes.sort((a, b) => a.height - b.height);
  }
  const wanted = sizes.map((size) => `${size.height}:${size.label}`).join();
  if (picker.dataset.sizes !== wanted) {
    picker.dataset.sizes = wanted;
    picker.setChoices(
      sizes.map((size) => ({ value: String(size.height), text: size.label })),
    );
  }
  picker.value = String(height);
}
