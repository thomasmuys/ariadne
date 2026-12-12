import {
  BACKLINK_PAGE_STEP,
  mentionFinder,
  type HostEvent,
  type PassageGroup,
} from '@ariadne/contracts';
import {
  linkSpot,
  mentionSpot,
  revealSpot,
  type Editor,
} from '@ariadne/editor';
import { latestAnswer } from '../latest-answer.ts';
import { $, type Shell } from '../shell.ts';
import { createMentionLinks, type MentionLinks } from './mention-links.ts';
import {
  currentTitles,
  groupItem,
  keepingFocus,
  type TitleOf,
} from './passage-view.ts';
import {
  buildSection,
  drawLinked,
  drawMentions,
  type BacklinkSection,
  type MentionState,
} from './section.ts';

/** Remembers whether Unlinked mentions is open, for every page. */
export const MENTIONS_OPEN_KEY = 'ariadne:unlinked-mentions';

export interface Backlinks {
  /** Shows the open page's backlinks, and its mentions when open. */
  load(): Promise<void>;
  /** Hides the list: no page is open. */
  clear(): void;
}

type Spot = (editor: Editor) => { from: number; to: number } | undefined;

/** What the lists show for the open page. */
interface Shown {
  /** The page the lists are for. */
  id: string | undefined;
  limit: number;
  linked: { pages: PassageGroup[]; total: number };
  mentions: MentionState;
  open: boolean;
}

/** Opens page `id`, then selects `spot` in it, if it is still there. */
async function openAt(shell: Shell, id: string, spot?: Spot): Promise<void> {
  shell.focusedId = id;
  await shell.openPage(id);
  const editor = shell.current?.id === id ? shell.current.editor : undefined;
  const range = editor && spot?.(editor);
  if (editor && range) revealSpot(editor, range);
}

/** Draws both lists from `shown`, keeping the keyboard where it was. */
function drawShown(
  shell: Shell,
  {
    section,
    parts,
    links,
  }: { section: HTMLElement; parts: BacklinkSection; links: MentionLinks },
  shown: Shown,
  retry: () => void,
): void {
  const target = shown.id;
  const { mentions } = shown;
  const find = mentions.kind === 'ready' && mentionFinder(mentions.title);
  const titleOf = currentTitles(shell);
  const item = (
    group: PassageGroup,
    spot: (at: number) => Spot,
    linkable: boolean,
  ) =>
    groupItem(group, titleOf, {
      open: () => shell.run(openAt(shell, group.id)),
      openAt: ({ at }) => shell.run(openAt(shell, group.id, spot(at))),
      ...(linkable && target
        ? { link: (passage) => shell.run(links.link(target, group, passage)) }
        : {}),
    });
  const linkAt = (at: number) => (editor: Editor) =>
    target ? linkSpot(editor.state.doc, target, at) : undefined;
  const mentionAt = (at: number) => (editor: Editor) =>
    find ? mentionSpot(editor.state.doc, find, at) : undefined;
  keepingFocus(
    section,
    () => {
      drawLinked(
        parts,
        shown.linked,
        shown.linked.pages.map((g) => item(g, linkAt, false)),
      );
      const found = mentions.kind === 'ready' ? mentions.pages : [];
      drawMentions(
        parts,
        { open: shown.open, mentions, retry, offline: !shell.connected },
        found.map((g) => item(g, mentionAt, true)),
      );
    },
    () => parts.toggle,
  );
}

/**
 * Under a page: **Linked from**, each page that links here with the
 * sentences its links sit in, and **Unlinked mentions**, the pages that
 * name this page's title without linking it, each with **Link**. A passage
 * opens its page at that spot. Both follow changes made anywhere.
 */
export function createBacklinks(shell: Shell): Backlinks {
  const { api } = shell;
  const section = $('#backlinks');
  const parts = buildSection(section);
  const shown: Shown = {
    id: undefined,
    limit: BACKLINK_PAGE_STEP,
    linked: { pages: [], total: 0 },
    mentions: { kind: 'idle' },
    open: localStorage.getItem(MENTIONS_OPEN_KEY) === 'open',
  };
  const linkedAnswers = latestAnswer(() => shown.id !== undefined);
  const mentionAnswers = latestAnswer(() => shown.id !== undefined);
  const reload = async () => {
    await Promise.all([loadMentions(), loadLinked()]);
  };
  const links = createMentionLinks(shell, {
    section,
    writing: () => mentionAnswers.drop(),
    changed: reload,
  });
  const titleOf = currentTitles(shell);
  /** The titles the lists were last drawn with. */
  let drawnTitles = '';
  const draw = () => {
    drawnTitles = shownTitles(shown, titleOf);
    drawShown(shell, { section, parts, links }, shown, () =>
      shell.run(loadMentions()),
    );
  };

  async function loadLinked(): Promise<void> {
    const asked = linkedAnswers.ask();
    const { id, limit } = shown;
    if (!id || !shell.connected) return;
    let answer: Shown['linked'];
    try {
      answer = await api.call('backlinks.list', { id, limit });
    } catch {
      return; // Deleted meanwhile, or the host went away: keep what is shown.
    }
    if (asked.stale() || shown.id !== id) return;
    // An answer like the one shown leaves the list alone under the pointer.
    if (JSON.stringify(answer) === JSON.stringify(shown.linked)) return;
    shown.linked = answer;
    draw();
  }

  async function loadMentions(): Promise<void> {
    const asked = mentionAnswers.ask();
    const { id } = shown;
    if (!id || !shown.open || !shell.connected) return;
    if (shown.mentions.kind !== 'ready') {
      shown.mentions = { kind: 'loading' };
      draw();
    }
    const title = shell.pagesById.get(id)?.title ?? '';
    try {
      const answer = await api.call('backlinks.mentions', { id });
      if (asked.stale() || shown.id !== id) return;
      const next: MentionState = { kind: 'ready', ...answer, title };
      if (JSON.stringify(next) === JSON.stringify(shown.mentions)) return;
      shown.mentions = next;
    } catch {
      if (asked.stale() || shown.id !== id) return;
      shown.mentions = { kind: 'error' };
    }
    draw();
  }

  function setOpen(open: boolean): void {
    shown.open = open;
    localStorage.setItem(MENTIONS_OPEN_KEY, open ? 'open' : 'closed');
    draw();
    if (open) shell.run(loadMentions());
  }

  parts.toggle.addEventListener('click', () => setOpen(!shown.open));
  parts.showMore.addEventListener('click', () => {
    shown.limit += BACKLINK_PAGE_STEP;
    shell.run(loadLinked());
  });
  api.onHostEvent((event) => {
    if (!shown.id) return;
    const look = changeToFollow(event, shown.id);
    if (look === 'linked') shell.run(loadLinked());
    else if (look === 'mentions') shell.run(loadMentions());
    else if (look === 'titles') {
      // After the tree takes the change: titles in the lists, and the
      // title mentions are looked for by.
      requestAnimationFrame(() => {
        if (mentionsOutdated(shown, shell.pagesById)) shell.run(loadMentions());
        const titles = shownTitles(shown, titleOf);
        if (titles !== drawnTitles) draw();
      });
    }
  });
  addMentionsCommand(shell, () => {
    if (!shown.open) setOpen(true);
    section.scrollIntoView({ block: 'start' });
    parts.toggle.focus();
  });

  return {
    async load() {
      const id = shell.current?.id;
      if (id !== shown.id) {
        Object.assign(shown, {
          id,
          limit: BACKLINK_PAGE_STEP,
          linked: { pages: [], total: 0 },
          mentions: { kind: 'idle' },
        });
        links.forget();
        section.hidden = !id;
        draw();
      }
      await reload();
    },
    clear() {
      shown.id = undefined;
      linkedAnswers.drop();
      mentionAnswers.drop();
      section.hidden = true;
    },
  };
}

/** **Show unlinked mentions** in Ctrl+K, which runs `show`. */
function addMentionsCommand(shell: Shell, show: () => void): void {
  shell.commands.add({
    id: 'page.unlinkedMentions',
    title: 'Show unlinked mentions',
    keywords: ['backlinks', 'linked from', 'link'],
    enabled: () => !!shell.current && shell.connected,
    run: show,
  });
}

/**
 * Whether Unlinked mentions must look again after a tree change: the page
 * was renamed, or a page it lists went to the trash.
 */
function mentionsOutdated(
  { id, mentions }: Shown,
  pagesById: Shell['pagesById'],
): boolean {
  if (mentions.kind !== 'ready' || !id) return false;
  return (
    pagesById.get(id)?.title !== mentions.title ||
    mentions.pages.some((group) => !pagesById.has(group.id))
  );
}

/** Every title the lists show, to tell whether a rename touched them. */
function shownTitles(shown: Shown, titleOf: TitleOf): string {
  const groups = [
    ...shown.linked.pages,
    ...(shown.mentions.kind === 'ready' ? shown.mentions.pages : []),
  ];
  return groups
    .flatMap((group) => [
      titleOf(group.id, group.title),
      ...group.passages.flatMap((passage) =>
        passage.parts.flatMap((part) =>
          part.pageId ? [titleOf(part.pageId, part.text)] : [],
        ),
      ),
    ])
    .join('\n');
}

/** Which list a host event changes for page `id`, if any. */
function changeToFollow(
  event: HostEvent,
  id: string,
): 'linked' | 'mentions' | 'titles' | undefined {
  if (event.event === 'backlinks.changed')
    return event.data.ids.includes(id) ? 'linked' : undefined;
  // The page's own text never mentions it; another page's may now.
  if (event.event === 'pages.edited')
    return event.data.ids.some((other) => other !== id)
      ? 'mentions'
      : undefined;
  return event.event === 'pages.changed' ? 'titles' : undefined;
}
