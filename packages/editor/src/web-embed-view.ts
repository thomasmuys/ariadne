import {
  WEB_EMBED_PARTITION,
  WEB_EMBED_SIZES,
  webEmbedSite,
  type WebEmbed,
} from '@ariadne/contracts';

/** What one web embed on screen needs from the editor and the app. */
export interface WebEmbedViewOptions {
  /** Opens the address in a browser tab. Without it, no button. */
  openWebPage: ((url: string) => void) | undefined;
  /** Saves a new height in the page; false when the page can't change. */
  setHeight: (height: number) => boolean;
  /** Whether the page can change now, so the size menu is on. */
  editable: () => boolean;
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
  const size = sizeMenu();
  const open = button('Open in tab');
  open.hidden = !options.openWebPage;
  const reload = button('Reload');
  head.append(site, size, open, reload);
  const fallback = fallbackCard(options.openWebPage);
  dom.append(head, fallback.dom);

  let shown = embed;
  let frame: HTMLElement | undefined;

  /** A fresh view: one that went to an error page may not load again. */
  function load(): void {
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
    site.textContent = webEmbedSite(shown.url);
    site.title = shown.url;
    showSize(size, shown.height);
    size.disabled = !options.editable();
    if (frame) frame.style.height = `${shown.height}px`;
  }

  open.addEventListener('click', () => options.openWebPage?.(shown.url));
  size.addEventListener('change', () => {
    // A page that can't change keeps the height it has.
    if (!options.setHeight(Number(size.value))) draw();
  });
  reload.addEventListener('click', load);
  draw();
  load();

  return {
    dom,
    /** Shows a changed embed; loads it afresh only when the address changed. */
    update(next: WebEmbed): void {
      const moved = next.url !== shown.url;
      shown = next;
      draw();
      if (moved) load();
    },
    destroy(): void {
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

/** The menu of heights. */
function sizeMenu(): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = 'web-embed-size';
  select.setAttribute('aria-label', 'Height');
  return select;
}

/** Lists the sizes, and the height itself when it is none of them. */
function showSize(select: HTMLSelectElement, height: number): void {
  const sizes: { label: string; height: number }[] = [...WEB_EMBED_SIZES];
  if (!sizes.some((size) => size.height === height)) {
    sizes.push({ label: `${height} px`, height });
    sizes.sort((a, b) => a.height - b.height);
  }
  const wanted = sizes.map((size) => `${size.height}:${size.label}`).join();
  if (select.dataset.sizes !== wanted) {
    select.dataset.sizes = wanted;
    select.replaceChildren(
      ...sizes.map((size) => {
        const option = document.createElement('option');
        option.value = String(size.height);
        option.textContent = size.label;
        return option;
      }),
    );
  }
  select.value = String(height);
}
