import type { GuideBundle, GuidePage } from '../../help/guide.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { dialogOpen } from '../modal.ts';
import type {
  SettingsContext,
  SettingsSection,
} from '../settings/settings-section.ts';
import { pageCommand } from './guide-actions.ts';
import { headingId, renderGuide } from './guide-render.ts';
import {
  indexGuide,
  searchGuide,
  type GuideHit,
  type GuideSection,
} from './guide-search.ts';
import { contentsList, hitList, imageUrls } from './help-lists.ts';
import { icon } from '../icons.ts';

/** What `openHelp` sends the section: the page and heading to show. */
const OPEN_HELP = 'ariadne:open-help';
interface HelpTarget {
  page?: string;
  anchor?: string;
}

/**
 * Shows Settings > Help, on guide page `page` (such as `use/pages`) and its
 * heading `anchor` when named. Any part of the window may call it.
 */
export function openHelp(page?: string, anchor?: string): void {
  document.dispatchEvent(
    new CustomEvent<HelpTarget>(OPEN_HELP, {
      detail: { ...(page ? { page } : {}), ...(anchor ? { anchor } : {}) },
    }),
  );
}

/**
 * Settings > Help: the user guide this build ships, read offline. Search
 * finds a section by its words; links between guide pages stay in Help,
 * and a page about a view or setting has a button that opens it. F1 and
 * Ctrl+K reach it too.
 */
export const helpSection: SettingsSection = {
  id: 'help',
  label: 'Help',
  group: 'Ariadne',
  description:
    'The user guide for the version you run. It works offline, and F1 opens it.',
  keywords: ['guide', 'documentation', 'docs', 'manual', 'how to', 'F1'],
  mount(root, context) {
    const reader = createHelpReader(root, context);
    document.addEventListener(OPEN_HELP, (event) => {
      const { page, anchor } = (event as CustomEvent<HelpTarget>).detail;
      context.open('help');
      if (page !== undefined) reader.showPage(page, anchor);
    });
    context.commands.add({
      id: 'help.open',
      title: 'Open Help',
      keywords: ['guide', 'documentation', 'docs', 'manual', 'F1'],
      run: () => openHelp(),
    });
    context.commands.addSource(() =>
      reader.pages().map((page) => ({
        id: `help.${page.path}`,
        title: `Help: ${page.label}`,
        keywords: ['help', 'guide', 'docs', page.group],
        run: () => openHelp(page.path),
      })),
    );
    document.addEventListener('keydown', (event) => {
      if (
        event.key !== 'F1' ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        dialogOpen()
      ) {
        return;
      }
      event.preventDefault();
      if (!event.repeat) openHelp();
    });
    // Page commands need the guide's titles, so it loads at start.
    reader.load();
    return { show: () => reader.load(), hide: () => reader.leave() };
  },
};

interface HelpReader {
  /** Loads the guide if it isn't yet; once loaded, does nothing. */
  load(): void;
  pages(): readonly GuidePage[];
  showPage(page: string, anchor?: string): void;
  /** Leaving Help: clears the search, so it opens on what was read. */
  leave(): void;
}

/** What the section draws: search, the contents, a page or search hits. */
function createHelpReader(
  root: HTMLElement,
  context: SettingsContext,
): HelpReader {
  const search = el('input', {
    type: 'search',
    className: 'field help-search',
    placeholder: 'Search help',
    autocomplete: 'off',
  });
  search.setAttribute('aria-label', 'Search help');
  const back = button('', () => goBack(), {
    className: 'quiet small with-icon help-back',
    hidden: true,
  });
  back.append(icon('back'), 'Back');
  const action = el('div', { className: 'help-action' });
  const status = el('p', {
    className: 'help-status',
    textContent: 'Loading the guide…',
  });
  status.setAttribute('role', 'status');
  const body = el('div', { className: 'help-body' });
  root.append(
    el('div', { className: 'help-bar' }, search, back, action),
    status,
    body,
  );

  const guide = loadGuide(context, status, () => {
    // What the user typed or asked for while it loaded wins over the contents.
    if (search.value.trim()) showHits();
    else if (wanted) showPage(wanted.page, wanted.anchor);
    else if (!page) showContents();
  });
  /** The page on screen, and the pages before it for Back. */
  let page: GuidePage | undefined;
  const history: string[] = [];
  /** A page asked for before the guide loaded. */
  let wanted: { page: string; anchor?: string } | undefined;

  function showContents(): void {
    page = undefined;
    history.length = 0;
    back.hidden = true;
    action.replaceChildren();
    body.replaceChildren(contentsList(guide.pages(), (path) => showPage(path)));
  }

  function showPage(path: string, anchor?: string, fromBack = false): void {
    const target = guide.pages().find((entry) => entry.path === path);
    if (!target) {
      if (!guide.loaded()) {
        wanted = { page: path, ...(anchor ? { anchor } : {}) };
        guide.load();
      }
      return;
    }
    wanted = undefined;
    search.value = '';
    if (!fromBack && page && page.path !== path) history.push(page.path);
    page = target;
    back.hidden = false;
    const command = pageCommand(target.path, context.commands);
    action.replaceChildren(
      ...(command
        ? [button(command.title, () => command.run(), { className: 'small' })]
        : []),
    );
    const article = pageArticle(target, guide.image, context, showPage);
    body.replaceChildren(article);
    const heading = article.querySelector<HTMLElement>(
      anchor ? `#${CSS.escape(headingId(anchor))}` : 'h1',
    );
    // A section opens at its heading; a page at its top, with Back in view.
    if (anchor) heading?.scrollIntoView({ block: 'start' });
    else search.scrollIntoView({ block: 'nearest' });
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }

  function goBack(): void {
    const previous = history.pop();
    if (previous) {
      showPage(previous, undefined, true);
      return;
    }
    showContents();
    search.focus();
  }

  function showHits(): void {
    const query = search.value.trim();
    if (!query) {
      if (page) showPage(page.path, undefined, true);
      else showContents();
      return;
    }
    action.replaceChildren();
    back.hidden = true;
    body.replaceChildren(
      hitList(guide.search(query), query, (path, at) => showPage(path, at)),
    );
  }

  search.addEventListener('input', showHits);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const first = guide.search(search.value)[0];
      if (first) showPage(first.section.page, first.section.anchor);
    } else if (event.key === 'Escape' && search.value) {
      event.preventDefault();
      search.value = '';
      showHits();
    }
  });

  return {
    load: guide.load,
    pages: guide.pages,
    showPage: (path, anchor) => showPage(path, anchor),
    leave() {
      if (search.value) {
        search.value = '';
        showHits();
      }
    },
  };
}

/** A guide page drawn for reading, its links kept inside Help. */
function pageArticle(
  page: GuidePage,
  image: (name: string) => string | undefined,
  context: SettingsContext,
  showPage: (path: string, anchor?: string) => void,
): HTMLElement {
  return el(
    'article',
    { className: 'help-article' },
    ...renderGuide(page.blocks, {
      image,
      openPage: (next, at) => showPage(next, at),
      openLink: (href) =>
        void context.api.openWebLink(href).catch(context.onError),
    }),
  );
}

interface LoadedGuide {
  load(): void;
  loaded(): boolean;
  pages(): readonly GuidePage[];
  image(name: string): string | undefined;
  search(query: string): GuideHit[];
}

/** Asks main for the guide once, and says in `status` while it can't show. */
function loadGuide(
  context: SettingsContext,
  status: HTMLElement,
  onLoad: () => void,
): LoadedGuide {
  let guide: GuideBundle | undefined;
  let sections: GuideSection[] = [];
  let image: (name: string) => string | undefined = () => undefined;
  let loading = false;
  return {
    load() {
      if (guide || loading) return;
      loading = true;
      context.api
        .guide()
        .then((bundle) => {
          guide = bundle;
          sections = indexGuide(bundle.pages);
          image = imageUrls(bundle.images);
          status.hidden = true;
          onLoad();
        })
        .catch((error: unknown) => {
          status.textContent = `The guide could not load: ${errorText(error)}`;
        })
        .finally(() => (loading = false));
    },
    loaded: () => guide !== undefined,
    pages: () => guide?.pages ?? [],
    image: (name) => image(name),
    search: (query) => searchGuide(sections, query),
  };
}
