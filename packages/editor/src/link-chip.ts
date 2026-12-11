import { Node, type Editor, type Range } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';

/** What a link chip node needs from the app. */
export interface LinkChipOptions {
  /** The item's current title, or undefined when it no longer exists. */
  titleOf: (id: string) => string | undefined;
  /** Opens the linked item. */
  open: (id: string) => void;
  /** False until titles have loaded, so chips don't look deleted meanwhile. */
  ready: () => boolean;
  /** The item's icon (an emoji) shown before its title, or empty for none. */
  iconOf: (id: string) => string;
}

interface LinkChipStorage {
  /** Draws every chip again, after titles changed. */
  refresh: Set<() => void>;
}

/** How one kind of link chip is stored and shown. */
export interface LinkChipSpec {
  /** The node's name, which is also how it is stored in Yjs. */
  name: string;
  /** The attribute that holds the item's id, such as `pageId`. */
  idAttribute: string;
  /** The `data-` attribute on the chip's `<a>`, such as `page-link`. */
  dataAttribute: string;
  className: string;
  /** Whether a stored id is one of this kind's ids. */
  valid: (id: unknown) => id is string;
  /** Shown for an item that is gone, without a stored title. */
  goneText: string;
  /** The tooltip for an item that is gone. */
  goneTitle: string;
  /** The tooltip for an item that can be opened. */
  openTitle: string;
  /**
   * Said after the title to screen readers, such as `conversation`, when
   * the chip is not a page link.
   */
  kindLabel?: string;
  /**
   * A second attribute that tells apart links to the same item, such as
   * the line of a file, kept as `data-<attribute>` when copied.
   */
  detail?: ChipDetail;
}

/** A second attribute of a chip, shown after its title. */
export interface ChipDetail {
  attribute: string;
  /** The stored value read from a copied chip, or null for none. */
  parse(value: string | null): unknown;
  /** What follows the title, such as `:42`, or '' for none. */
  suffix(value: unknown): string;
}

/**
 * An inline link to another item (a page, a conversation), shown as a chip
 * with the item's current title. `title` keeps the title it had when linked,
 * for an item that is gone or whose title has not loaded yet.
 */
export function linkChipNode(spec: LinkChipSpec) {
  const dataKey = spec.dataAttribute.replace(/-(\w)/g, (_, letter: string) =>
    letter.toUpperCase(),
  );
  return Node.create<LinkChipOptions, LinkChipStorage>({
    name: spec.name,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,

    addOptions() {
      return {
        titleOf: () => undefined,
        open: () => {},
        ready: () => true,
        iconOf: () => '',
      };
    },

    addStorage() {
      return { refresh: new Set() };
    },

    addAttributes() {
      return {
        [spec.idAttribute]: { default: '' },
        title: { default: '' },
        ...(spec.detail ? { [spec.detail.attribute]: { default: null } } : {}),
      };
    },

    parseHTML() {
      return [
        {
          tag: `a[data-${spec.dataAttribute}]`,
          // Ahead of the Link mark, which also matches <a>.
          priority: 60,
          getAttrs: (element) => parseChip(spec, element),
        },
      ];
    },

    renderHTML({ node }) {
      // Copied chips carry the item's current title.
      const id = String(node.attrs[spec.idAttribute]);
      const title = this.options.titleOf(id) ?? String(node.attrs.title);
      return [
        'a',
        {
          class: spec.className,
          [`data-${spec.dataAttribute}`]: id,
          ...detailData(spec, node.attrs),
        },
        (title || 'Untitled') + suffixOf(spec, node.attrs),
      ];
    },

    renderText({ node }) {
      return (
        (this.options.titleOf(String(node.attrs[spec.idAttribute])) ??
          String(node.attrs.title)) + suffixOf(spec, node.attrs)
      );
    },

    addNodeView() {
      const openable = (id: unknown): id is string =>
        canOpen(spec, this.options, id);
      return ({ node: initial }) => {
        let node = initial;
        const dom = document.createElement('a');
        dom.className = spec.className;
        dom.contentEditable = 'false';
        const draw = () => {
          const id = String(node.attrs[spec.idAttribute]);
          dom.dataset[dataKey] = id;
          drawChip(dom, spec, this.options, {
            id,
            stored: String(node.attrs.title),
            suffix: suffixOf(spec, node.attrs),
          });
        };
        draw();
        // A click opens the item; selecting it to move or delete stays on
        // the keyboard, where Enter opens it.
        dom.addEventListener('click', (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          const id: unknown = node.attrs[spec.idAttribute];
          if (openable(id)) this.options.open(id);
        });
        this.storage.refresh.add(draw);
        return {
          dom,
          update: (next) => {
            if (next.type !== node.type) return false;
            node = next;
            draw();
            return true;
          },
          destroy: () => this.storage.refresh.delete(draw),
        };
      };
    },

    addKeyboardShortcuts() {
      return {
        Enter: ({ editor }) => {
          const { selection } = editor.state;
          if (
            !(selection instanceof NodeSelection) ||
            selection.node.type.name !== spec.name
          ) {
            return false;
          }
          const id: unknown = selection.node.attrs[spec.idAttribute];
          if (canOpen(spec, this.options, id)) {
            this.options.open(id);
          }
          return true;
        },
      };
    },
  });
}

/**
 * Whether a chip opens its item: one that exists, or any while titles still
 * load, so the app shows the item or why it cannot yet instead of nothing.
 */
function canOpen(
  spec: LinkChipSpec,
  options: LinkChipOptions,
  id: unknown,
): id is string {
  return (
    spec.valid(id) && (options.titleOf(id) !== undefined || !options.ready())
  );
}

/** A copied chip's attributes, or false when it is not one of this kind. */
function parseChip(
  spec: LinkChipSpec,
  element: HTMLElement,
): Record<string, unknown> | false {
  const id = element.getAttribute(`data-${spec.dataAttribute}`);
  if (!spec.valid(id)) return false;
  const { detail } = spec;
  if (!detail) return { [spec.idAttribute]: id, title: element.textContent };
  const value = detail.parse(element.getAttribute(`data-${detail.attribute}`));
  // The copied text carries the detail; the title is without it.
  const text = element.textContent;
  const suffix = detail.suffix(value);
  return {
    [spec.idAttribute]: id,
    title:
      suffix && text.endsWith(suffix) ? text.slice(0, -suffix.length) : text,
    [detail.attribute]: value,
  };
}

/** The `data-` attribute that keeps a chip's detail when copied, if any. */
function detailData(
  spec: LinkChipSpec,
  attrs: Record<string, unknown>,
): Record<string, string> {
  const { detail } = spec;
  if (!detail?.suffix(attrs[detail.attribute])) return {};
  return { [`data-${detail.attribute}`]: String(attrs[detail.attribute]) };
}

/** What follows a chip's title: its detail, such as a file's `:42`. */
function suffixOf(spec: LinkChipSpec, attrs: Record<string, unknown>): string {
  return spec.detail ? spec.detail.suffix(attrs[spec.detail.attribute]) : '';
}

/**
 * Draws a chip for item `id`: its current title, or the stored one once
 * gone, then `suffix`.
 */
function drawChip(
  dom: HTMLElement,
  spec: LinkChipSpec,
  options: LinkChipOptions,
  { id, stored, suffix }: { id: string; stored: string; suffix: string },
): void {
  const title = options.titleOf(id);
  const gone = title === undefined && options.ready();
  dom.classList.toggle('missing', gone);
  // Drawn by the stylesheet in place of the usual mark.
  const icon = gone ? '' : options.iconOf(id);
  if (icon) dom.dataset.icon = icon;
  else delete dom.dataset.icon;
  dom.textContent =
    (gone ? stored || spec.goneText : (title ?? stored) || 'Untitled') + suffix;
  dom.title = gone ? spec.goneTitle : spec.openTitle;
  if (spec.kindLabel) {
    dom.setAttribute('aria-label', `${dom.textContent}, ${spec.kindLabel}`);
  }
}

/** Shows every chip of one kind with its current title again. */
export function refreshLinkChips(editor: Editor, name: string): void {
  const storage = (
    editor.storage as unknown as Record<string, LinkChipStorage | undefined>
  )[name];
  for (const draw of storage?.refresh ?? []) draw();
}

/** Replaces `range` (the typed `[[query`) with a chip, then a space. */
export function insertLinkChip(
  editor: Editor,
  range: Range,
  name: string,
  attrs: Record<string, string>,
): boolean {
  return editor
    .chain()
    .focus()
    .insertContentAt(range, [
      { type: name, attrs },
      { type: 'text', text: ' ' },
    ])
    .run();
}
