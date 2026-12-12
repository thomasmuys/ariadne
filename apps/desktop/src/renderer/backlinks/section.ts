import { BACKLINK_PAGE_STEP, type PassageGroup } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { icon } from '../icons.ts';

/** What Unlinked mentions knows: nothing yet, looking, failed, or found. */
export type MentionState =
  | { kind: 'idle' | 'loading' | 'error' }
  | { kind: 'ready'; pages: PassageGroup[]; more: boolean; title: string };

/** The elements under a page that the lists draw into. */
export interface BacklinkSection {
  linkedPart: HTMLElement;
  linkedCount: HTMLElement;
  linkedList: HTMLUListElement;
  showMore: HTMLButtonElement;
  toggle: HTMLButtonElement;
  mentionsCount: HTMLElement;
  mentionsNote: HTMLElement;
  mentionsList: HTMLUListElement;
  mentionsMore: HTMLElement;
  mentionsBody: HTMLElement;
}

/** Builds Linked from and Unlinked mentions inside `section`. */
export function buildSection(section: HTMLElement): BacklinkSection {
  const linkedCount = el('span', { className: 'backlinks-count' });
  const linkedList = el('ul', { className: 'backlink-pages' });
  const showMore = el('button', {
    type: 'button',
    className: 'quiet small backlinks-more',
  });
  const linkedPart = el(
    'div',
    { className: 'backlinks-part' },
    el('h2', { className: 'backlinks-head' }, 'Linked from ', linkedCount),
    linkedList,
    showMore,
  );
  const mentionsCount = el('span', { className: 'backlinks-count' });
  const toggle = el(
    'button',
    { type: 'button', className: 'quiet backlinks-toggle' },
    icon('chevronRight'),
    'Unlinked mentions ',
    mentionsCount,
  );
  toggle.setAttribute('aria-controls', 'unlinked-mentions');
  const mentionsNote = el('p', { className: 'backlinks-note' });
  const mentionsList = el('ul', { className: 'backlink-pages' });
  const mentionsMore = el('p', {
    className: 'backlinks-note',
    textContent: 'More pages name it; these are the first 50.',
  });
  const mentionsBody = el(
    'div',
    { id: 'unlinked-mentions' },
    mentionsNote,
    mentionsList,
    mentionsMore,
  );
  section.replaceChildren(
    linkedPart,
    el(
      'div',
      { className: 'backlinks-part' },
      el('h2', { className: 'backlinks-head' }, toggle),
      mentionsBody,
    ),
  );
  return {
    linkedPart,
    linkedCount,
    linkedList,
    showMore,
    toggle,
    mentionsCount,
    mentionsNote,
    mentionsList,
    mentionsMore,
    mentionsBody,
  };
}

/** Draws Linked from's count, list items and Show more. */
export function drawLinked(
  parts: BacklinkSection,
  linked: { pages: PassageGroup[]; total: number },
  items: HTMLLIElement[],
): void {
  parts.linkedPart.hidden = linked.total === 0;
  parts.linkedCount.textContent = String(linked.total);
  parts.linkedList.replaceChildren(...items);
  const rest = linked.total - linked.pages.length;
  parts.showMore.hidden = rest <= 0;
  parts.showMore.textContent = `Show ${Math.min(rest, BACKLINK_PAGE_STEP)} more`;
}

/** Draws Unlinked mentions: folded or open, its note, count and items. */
export function drawMentions(
  parts: BacklinkSection,
  {
    open,
    mentions,
    retry,
    offline,
  }: {
    open: boolean;
    mentions: MentionState;
    retry: () => void;
    offline: boolean;
  },
  items: HTMLLIElement[],
): void {
  parts.toggle.setAttribute('aria-expanded', String(open));
  parts.mentionsBody.hidden = !open;
  const ready = mentions.kind === 'ready' ? mentions : undefined;
  parts.mentionsCount.textContent = ready
    ? `${ready.pages.length}${ready.more ? '+' : ''}`
    : '';
  parts.mentionsMore.hidden = !ready?.more;
  parts.mentionsNote.hidden = !!ready && ready.pages.length > 0;
  parts.mentionsNote.replaceChildren(...mentionNote(mentions, retry, offline));
  parts.mentionsList.replaceChildren(...items);
}

/** What Unlinked mentions says above its list, or instead of it. */
function mentionNote(
  mentions: MentionState,
  retry: () => void,
  offline: boolean,
): (Node | string)[] {
  if (offline && mentions.kind !== 'ready')
    return ['Offline: mentions show once Ariadne reconnects.'];
  if (mentions.kind === 'loading' || mentions.kind === 'idle')
    return ['Looking for pages that name this one…'];
  if (mentions.kind === 'error') {
    const again = el('button', {
      type: 'button',
      className: 'quiet small',
      textContent: 'Try again',
    });
    again.dataset.focusKey = 'mentions:again';
    again.addEventListener('click', retry);
    return ['Couldn’t look for mentions. ', again];
  }
  return ['No other page names this one without linking it.'];
}
