import { mergeAttributes, Node } from '@tiptap/core';

/**
 * The kinds of callout, in the order clicking the icon cycles through them.
 * They match GitHub's alerts (`> [!WARNING]`), which is how agents read them.
 */
export const CALLOUT_KINDS = [
  'note',
  'tip',
  'important',
  'warning',
  'caution',
] as const;

export type CalloutKind = (typeof CALLOUT_KINDS)[number];

/** The icon and the word screen readers hear for each kind. */
export const CALLOUT_LOOK: Record<
  CalloutKind,
  { icon: string; label: string }
> = {
  note: { icon: 'ℹ️', label: 'Note' },
  tip: { icon: '💡', label: 'Tip' },
  important: { icon: '❗', label: 'Important' },
  warning: { icon: '⚠️', label: 'Warning' },
  caution: { icon: '🛑', label: 'Caution' },
};

/** A stored kind, or `note` for anything unknown. */
export function calloutKind(value: unknown): CalloutKind {
  return CALLOUT_KINDS.includes(value as CalloutKind)
    ? (value as CalloutKind)
    : 'note';
}

/** The kind after `kind`, wrapping round. */
export function nextCalloutKind(kind: CalloutKind): CalloutKind {
  return CALLOUT_KINDS[
    (CALLOUT_KINDS.indexOf(kind) + 1) % CALLOUT_KINDS.length
  ]!;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      /** Wraps the selected blocks in a callout. */
      setCallout: (kind?: CalloutKind) => ReturnType;
    };
  }
}

/**
 * A boxed block with an icon, for notes and warnings. Clicking the icon
 * changes the kind; the content is ordinary blocks.
 */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: 'note',
        parseHTML: (element) => calloutKind(element.getAttribute('data-kind')),
        renderHTML: ({ kind }) => ({ 'data-kind': calloutKind(kind) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'callout' }),
      0,
    ];
  },

  addCommands() {
    return {
      setCallout:
        (kind = 'note') =>
        ({ commands }) =>
          commands.wrapIn(this.name, { kind }),
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.dataset.type = 'callout';
      const icon = document.createElement('button');
      icon.type = 'button';
      icon.className = 'callout-icon';
      icon.contentEditable = 'false';
      const content = document.createElement('div');
      content.className = 'callout-content';
      dom.append(icon, content);

      let kind = calloutKind(node.attrs.kind);
      const draw = () => {
        const look = CALLOUT_LOOK[kind];
        dom.dataset.kind = kind;
        icon.textContent = look.icon;
        icon.setAttribute(
          'aria-label',
          `${look.label} callout. Change to ${CALLOUT_LOOK[nextCalloutKind(kind)].label}`,
        );
        icon.title = 'Change kind';
      };
      draw();

      // Keep the cursor where it is: the click is not an edit of the text.
      icon.addEventListener('mousedown', (event) => event.preventDefault());
      icon.addEventListener('click', () => {
        const pos = getPos();
        if (typeof pos !== 'number' || !editor.isEditable) return;
        const current = editor.state.doc.nodeAt(pos);
        if (current?.type.name !== 'callout') return;
        editor.view.dispatch(
          editor.state.tr.setNodeAttribute(
            pos,
            'kind',
            nextCalloutKind(calloutKind(current.attrs.kind)),
          ),
        );
      });

      return {
        dom,
        contentDOM: content,
        update: (updated) => {
          if (updated.type.name !== 'callout') return false;
          kind = calloutKind(updated.attrs.kind);
          draw();
          return true;
        },
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' &&
          (icon.contains(mutation.target) ||
            (mutation.target === dom && mutation.type === 'attributes')),
        stopEvent: (event) => icon.contains(event.target as globalThis.Node),
      };
    };
  },
});
