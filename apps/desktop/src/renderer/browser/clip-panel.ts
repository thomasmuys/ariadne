import type { Page } from '@ariadne/contracts';
import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import {
  createClipDom,
  drawTargets,
  nextTarget,
  targetKey,
  type ClipDom,
  type ClipWhat,
} from './clip-dom.ts';
import { clippedText, clipTargets, type ClipTarget } from './clip-targets.ts';
import { latestAnswer } from '../latest-answer.ts';

type ClipApi = Pick<AriadneBridge, 'call' | 'readClip'>;

export interface ClipPanelOptions {
  /** The empty panel, beside the page area. */
  panel: HTMLElement;
  /** The button that opens and closes the panel. */
  toggle: HTMLButtonElement;
  api: ClipApi;
  /** Every page, as the sidebar shows them. */
  pages(): readonly Page[];
  /** The page open behind the browser, if any. */
  currentPage(): string | undefined;
  /** The project a new page joins, if one is chosen. */
  project(): string | undefined;
  /** The panel made a page: the sidebar should show it. */
  onPageCreated(): void;
  openPage(id: string): void;
  activeTab(): BrowserTab | undefined;
}

export interface ClipPanel {
  show(): void;
  hide(): void;
  /** Shows what the active tab can clip; call when the tabs change. */
  render(): void;
}

/**
 * The panel beside a web tab that clips it into a page: pick a page (or
 * name a new one), then save the tab as a link card, or clip the text
 * selected in it, or its article. It stays open while the user browses,
 * so several parts of a site can go to the same page.
 */
export function createClipPanel(options: ClipPanelOptions): ClipPanel {
  const { panel, toggle, api } = options;
  let open = false;
  let targets: ClipTarget[] = [];
  let chosen: string | undefined;
  /** The page the last clip went to: offered first next time. */
  let lastPage: string | undefined;
  let busy = false;
  /** Only the newest clip may say how it went, while the panel is open. */
  const clips = latestAnswer(() => open);
  let openTarget: string | undefined;
  /** Pages made here that the sidebar's list may not hold yet. */
  let made: Page[] = [];
  const dom = createClipDom(panel, () => hide(true));

  function list(): void {
    const pages = options.pages();
    made = made.filter((page) => !pages.some((each) => each.id === page.id));
    targets = clipTargets([...pages, ...made], dom.find.value, [
      lastPage,
      options.currentPage(),
    ]);
    if (!targets.some((target) => targetKey(target) === chosen)) {
      chosen = targets[0] && targetKey(targets[0]);
    }
    drawTargets(dom, targets, chosen, (key) => {
      chosen = key;
      list();
    });
    render();
  }

  function render(): void {
    const tab = options.activeTab();
    const ready = !!tab?.url && !tab.error && chosen !== undefined;
    for (const button of Object.values(dom.actions)) {
      button.disabled = !ready;
      // Not `disabled` while busy: that would drop focus from the button pressed.
      button.setAttribute('aria-disabled', String(busy));
    }
  }

  function say(text: string, page?: string): void {
    dom.statusText.textContent = text;
    openTarget = page;
    dom.openButton.hidden = !page;
  }

  async function clip(what: ClipWhat): Promise<void> {
    const tab = options.activeTab();
    const target = targets.find((each) => targetKey(each) === chosen);
    if (!tab?.url || !target || busy) return;
    const asked = clips.ask();
    let madePage: string | undefined;
    const report = (text: string, page?: string) => {
      if (!asked.stale()) say(text, page);
    };
    busy = true;
    report(what === 'link' ? 'Saving…' : 'Clipping…');
    render();
    try {
      const done = await clipInto(api, {
        what,
        tab,
        target,
        project: options.project() ?? null,
        onMade: (page) => (madePage = tookPage(page)),
      });
      if (typeof done === 'string') report(done);
      else {
        lastPage = done.id;
        report(clippedText(what, target.title, done.truncated), done.id);
      }
    } catch (error) {
      report(failureText(error, target, madePage), madePage);
    } finally {
      busy = false;
      if (open) list();
    }
  }

  /** Lists and chooses a page made for a clip; keeps text typed since. */
  function tookPage(page: Page): string {
    made.push(page);
    options.onPageCreated();
    if (dom.find.value.trim().replace(/\s+/g, ' ') === page.title)
      dom.find.value = '';
    chosen = page.id;
    return page.id;
  }

  function show(): void {
    if (!open) say('');
    open = true;
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    list();
    dom.find.focus();
  }

  function hide(returnFocus = false): void {
    if (!open) return;
    open = false;
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (returnFocus) toggle.focus();
  }

  listen(
    { dom, panel, toggle },
    {
      clip: (what) => void clip(what),
      move: (by) => {
        chosen = nextTarget(targets, chosen, by);
        list();
      },
      list,
      close: () => hide(true),
      toggle: () => (open ? hide(true) : show()),
      open: () => {
        if (openTarget) options.openPage(openTarget);
      },
    },
  );
  panel.hidden = true;
  return {
    show,
    hide: () => hide(),
    render,
  };
}

/** Wires the panel's controls to what they do. */
function listen(
  {
    dom,
    panel,
    toggle,
  }: { dom: ClipDom; panel: HTMLElement; toggle: HTMLButtonElement },
  on: {
    clip(what: ClipWhat): void;
    move(by: number): void;
    list(): void;
    close(): void;
    toggle(): void;
    open(): void;
  },
): void {
  for (const what of ['selection', 'article', 'link'] as const) {
    dom.actions[what].addEventListener('click', () => on.clip(what));
  }
  dom.find.addEventListener('input', () => on.list());
  dom.find.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    on.move(event.key === 'ArrowDown' ? 1 : -1);
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    on.close();
  });
  dom.openButton.addEventListener('click', () => on.open());
  toggle.setAttribute('aria-controls', panel.id);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.addEventListener('click', () => on.toggle());
}

/** Why a clip failed, saying so when its new page was made anyway. */
function failureText(
  error: unknown,
  target: ClipTarget,
  made?: string,
): string {
  const why = errorText(error);
  return made ? `Made “${target.title}”, but the clip failed: ${why}` : why;
}

interface ClipRequest {
  what: ClipWhat;
  tab: BrowserTab;
  target: ClipTarget;
  /** The project a new page joins. */
  project: string | null;
  /** Called with the page made for a new target. */
  onMade(page: Page): void;
}

/**
 * Clips the tab into the target page, making that page first if it is new.
 * Resolves to why nothing was clipped when the web page gave no text.
 */
async function clipInto(
  api: ClipApi,
  { what, tab, target, project, onMade }: ClipRequest,
): Promise<{ id: string; truncated: boolean } | string> {
  const pageFor = async () => {
    if (target.kind === 'page') return target.id;
    const page = await api.call('pages.create', {
      title: target.title,
      projectId: project,
    });
    onMade(page);
    return page.id;
  };
  if (what === 'link') {
    const pageId = await pageFor();
    await api.call('clips.link', { pageId, url: tab.url, title: tab.title });
    return { id: pageId, truncated: false };
  }
  const read = await api.readClip({ id: tab.id, mode: what });
  if (!read.markdown.trim()) {
    if (read.truncated) return 'That is too long to clip at once.';
    return what === 'selection'
      ? 'Select some text on the page first.'
      : 'This page has no article text to clip.';
  }
  const pageId = await pageFor();
  const { url, title, markdown, truncated } = read;
  await api.call('clips.text', { pageId, url, title, markdown });
  return { id: pageId, truncated };
}
