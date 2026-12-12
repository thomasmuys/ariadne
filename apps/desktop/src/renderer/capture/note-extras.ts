import { fileUrl, type CapturedWebPage } from '@ariadne/contracts';
import type { OfferedWebPage } from '../../capture-web-page.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { icon } from '../icons.ts';
import { targetText, type ChosenTarget } from './capture-target.ts';
import { createPictures, type Picture } from './pictures.ts';

export interface NoteExtrasOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** The capture box: it gets the keyboard back when a chip goes. */
  input: HTMLInputElement;
  /** The target, pictures or web page changed: placeholders and sizes follow. */
  onChange(): void;
  /** Something could not be added, in words for the user. */
  onError(message: string): void;
}

export interface NoteExtras {
  /** The chips under the box: target, pictures, web page. */
  readonly element: HTMLElement;
  /** Where the note goes; undefined for the Inbox. */
  target: ChosenTarget | undefined;
  /** Takes a paste that is only pictures and stores them; true when it took it. */
  paste(event: ClipboardEvent): boolean;
  /** The web page in front, offered to add; null for none. */
  offer(
    page: OfferedWebPage | null,
    savePage: (selection: string) => Promise<void>,
  ): void;
  /** Adds the offered web page, or takes it off; false when none is offered. */
  toggleWebPage(): boolean;
  /** Whether there is a picture or web page to save, even without text. */
  readonly filled: boolean;
  /** Whether a web page is offered and not added yet. */
  readonly webPageOffered: boolean;
  /** The stored pictures and the added web page, once uploads end. */
  read(): Promise<{ pictures: string[]; webPage?: CapturedWebPage }>;
  /** Drops the pictures and web page after a save or cancel; the target stays. */
  clear(): void;
}

/** A removable chip: its words, then ×; pressing it calls `onPress`. */
function chip(
  text: string,
  label: string,
  onPress: () => void,
  before?: Node,
): HTMLButtonElement {
  const remove = button('', onPress);
  remove.className = 'capture-chip';
  remove.setAttribute('aria-label', label);
  remove.title = label;
  if (before) remove.append(before);
  remove.append(el('span', { textContent: text }), icon('close'));
  return remove;
}

/** The chip for the web page in front: offered (dashed) or added. */
function webPageChip(
  page: CapturedWebPage,
  added: boolean,
  toggle: () => void,
): HTMLButtonElement {
  const title = page.title.trim() || new URL(page.url).hostname;
  if (added) {
    const text = page.selection ? `${title} and selection` : title;
    return chip(text, `Remove ${title}`, toggle, icon('link'));
  }
  const add = button('', toggle);
  add.className = 'capture-chip offer';
  const what = page.selection ? 'page and selected text' : 'page';
  add.title = `Add the ${what} to the note (Ctrl+L)`;
  add.setAttribute('aria-label', `Add the ${what}: ${title}`);
  add.append(icon('plus'), el('span', { textContent: title }));
  return add;
}

function selectionNotice(
  clip: string,
  full: string | null,
  savePage: (selection: string) => Promise<void>,
): HTMLElement {
  const count =
    clip.match(/\S+/g)?.filter((word) => /[\p{L}\p{N}]/u.test(word)).length ??
    0;
  const fits =
    count === 1 ? '1 word fits' : `${count.toLocaleString()} words fit`;
  const message = count
    ? `Only the first ${fits} in a note. The rest will be left out.`
    : clip
      ? 'Only the start of the selection fits in a note.'
      : 'None of the selected text fits in a note.';
  const status = el('span', { textContent: message });
  status.setAttribute('role', 'alert');
  const notice = el('div', { className: 'capture-selection' }, status);
  if (!full) {
    status.append(' Select a smaller part to save it as a page.');
    return notice;
  }
  const save = button(
    'Save as a page',
    () => {
      if (save.hasAttribute('aria-busy')) return;
      save.textContent = 'Saving…';
      save.setAttribute('aria-busy', 'true');
      void savePage(full).finally(() => {
        save.textContent = 'Save as a page';
        save.removeAttribute('aria-busy');
      });
    },
    {
      className: 'capture-chip',
      title: 'Save the whole selection and note on a new page',
    },
  );
  notice.append(save);
  return notice;
}

/**
 * What a captured note carries beside its text, as chips under the box:
 * the place it goes, pasted pictures, and the web page that was in front.
 */
export function createNoteExtras(options: NoteExtrasOptions): NoteExtras {
  const { input } = options;
  const element = el('div', { className: 'capture-extras' });
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Added to the note');
  element.hidden = true;
  let target: ChosenTarget | undefined;
  let offered: CapturedWebPage | null = null;
  let webPageAdded = false;
  let notice: HTMLElement | undefined;
  let drawn = '';
  const pictures = createPictures({
    api: options.api,
    onChange: () => draw(),
    onError: options.onError,
  });
  /** Runs a chip's action, then gives the keyboard back to the box. */
  const then = (action: () => void) => () => {
    action();
    draw();
    input.focus();
  };
  const toggleWebPage = () => (webPageAdded = !webPageAdded);

  function pictureChip(picture: Picture, index: number): HTMLButtonElement {
    const thumb = picture.id
      ? el('img', { src: fileUrl(picture.id), alt: '' })
      : undefined;
    const remove = chip(
      picture.id ? 'Picture' : 'Adding picture…',
      `Remove picture ${index + 1}`,
      then(() => pictures.remove(picture)),
      thumb,
    );
    if (!picture.id) remove.setAttribute('aria-busy', 'true');
    return remove;
  }

  /** Draws the chips again only when what they say changed, never under a press. */
  function draw(): void {
    const key = JSON.stringify([
      target,
      pictures.all.map((picture) => picture.id ?? ''),
      offered,
      webPageAdded,
    ]);
    if (key === drawn) return;
    drawn = key;
    const chips: HTMLElement[] = [];
    if (target) {
      const name = `To ${targetText(target)}`;
      const toInbox = then(() => (target = undefined));
      chips.push(chip(name, `${name}. Send to Inbox instead`, toInbox));
    }
    chips.push(...pictures.all.map(pictureChip));
    if (offered)
      chips.push(webPageChip(offered, webPageAdded, then(toggleWebPage)));
    if (webPageAdded && notice) chips.push(notice);
    element.replaceChildren(...chips);
    element.hidden = chips.length === 0;
    options.onChange();
  }

  return {
    element,
    get target() {
      return target;
    },
    set target(next) {
      target = next;
      draw();
    },
    paste: (event) => pictures.paste(event),
    offer(page, savePage) {
      // Only the explicit page action sends the whole selection to the host.
      offered = page && {
        url: page.url,
        title: page.title,
        selection: page.selection,
      };
      notice =
        page?.fullSelection !== undefined
          ? selectionNotice(page.selection, page.fullSelection, savePage)
          : undefined;
      webPageAdded = false;
      draw();
    },
    toggleWebPage() {
      if (!offered) return false;
      toggleWebPage();
      draw();
      return true;
    },
    get filled() {
      return pictures.all.length > 0 || (webPageAdded && offered !== null);
    },
    get webPageOffered() {
      return offered !== null && !webPageAdded;
    },
    async read() {
      const webPage = webPageAdded && offered;
      return {
        pictures: await pictures.read(),
        ...(webPage ? { webPage } : {}),
      };
    },
    clear() {
      pictures.clear();
      offered = null;
      notice = undefined;
      webPageAdded = false;
      draw();
    },
  };
}
