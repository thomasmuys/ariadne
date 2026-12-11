import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { fromBase64, keyLabel, toBase64 } from '@ariadne/editor';
import * as Y from 'yjs';
import { button, el } from '../dom.ts';
import { commandKey } from '../shell.ts';
import type { MountEditor, MountedEditor } from '../task-descriptions.ts';

/** True when a comment holds nothing but empty paragraphs. */
export function isBlank(doc: Y.Doc): boolean {
  return doc
    .getXmlFragment(PAGE_CONTENT_FIELD)
    .toArray()
    .every(
      (block) =>
        block instanceof Y.XmlElement &&
        block.nodeName === 'paragraph' &&
        block
          .toArray()
          .every(
            (inline) =>
              inline instanceof Y.XmlText &&
              (inline.toDelta() as { insert: unknown }[]).every(
                ({ insert }) => typeof insert === 'string' && !insert.trim(),
              ),
          ),
    );
}

export interface CommentFormOptions {
  mountEditor: MountEditor;
  /** Names the editor for screen readers. */
  label: string;
  placeholder?: string;
  /** What the send button says: Comment, or Save. */
  submit: string;
  /** The words it starts with, as a Yjs state in base64. */
  initial?: string | undefined;
  /** Sends the words; resolves true once they are stored. */
  onSubmit(state: string): Promise<boolean>;
  /** Shows a Cancel button, which Esc presses too. */
  onCancel?: (() => void) | undefined;
  /** After each change, with the words, or undefined once blank. */
  onChange?: ((state: string | undefined) => void) | undefined;
  /** Empties the box once its comment is stored, for the next one. */
  clearOnSend?: boolean;
}

export interface CommentForm {
  readonly element: HTMLElement;
  /** The words as a Yjs state in base64, or undefined when blank. */
  words(): string | undefined;
  focus(): void;
  destroy(): void;
}

/**
 * An editor to write a comment in, with the page editor's formatting,
 * `[[` links and task mentions, and a button that sends it (Ctrl+Enter).
 * While a send is on its way the button says so and a second one waits.
 */
export function createCommentForm(options: CommentFormOptions): CommentForm {
  const { submit, onSubmit, onCancel, onChange } = options;
  const element = el('div', { className: 'task-comment-form' });
  const host = el('div', { className: 'task-comment-editor' });
  if (options.placeholder) host.dataset.placeholder = options.placeholder;
  const send = button(submit, () => void sendNow(), {
    className: options.onCancel ? 'small' : 'primary small',
    title: `${submit} (${keyLabel('Mod-Enter')})`,
  });
  send.dataset.focusKey = `comment:${submit}`;
  const actions = el('div', { className: 'task-comment-actions' });
  if (onCancel) {
    const cancel = button('Cancel', onCancel, {
      className: 'quiet small',
      title: `Cancel (${keyLabel('Escape')})`,
    });
    actions.append(cancel);
  }
  actions.append(send);
  element.append(host, actions);

  let doc = new Y.Doc();
  if (options.initial) Y.applyUpdate(doc, fromBase64(options.initial));
  let editor: MountedEditor = mount();
  let sending = false;
  /** The form was closed, perhaps while a send was on its way. */
  let destroyed = false;

  function mount(): MountedEditor {
    doc.on('update', changed);
    return options.mountEditor(host, doc, options.label, {
      comment: { editable: true },
    });
  }

  function words(): string | undefined {
    return isBlank(doc) ? undefined : toBase64(Y.encodeStateAsUpdate(doc));
  }

  function changed(): void {
    const blank = isBlank(doc);
    // The editor has no placeholder of its own: the box draws it.
    host.dataset.empty = String(blank);
    send.disabled = sending || blank;
    onChange?.(words());
  }

  async function sendNow(): Promise<void> {
    const state = words();
    if (!state || sending) return;
    sending = true;
    send.textContent = submit === 'Save' ? 'Saving…' : 'Sending…';
    // Words typed now would be lost when the box clears for the next one.
    editor.setEditable?.(false);
    changed();
    let stored: boolean;
    try {
      stored = await onSubmit(state);
    } finally {
      sending = false;
      send.textContent = submit;
    }
    if (destroyed) return;
    editor.setEditable?.(true);
    if (stored && options.clearOnSend) clear();
    else changed();
  }

  /** Starts over with an empty box, keeping focus in it. */
  function clear(): void {
    const typing = host.contains(document.activeElement);
    editor.destroy();
    doc.destroy();
    doc = new Y.Doc();
    editor = mount();
    changed();
    if (typing) editor.focus();
  }

  /** A `[[` or mention list was open when Esc went down: Esc closes it. */
  let menuOpen = false;
  host.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        menuOpen =
          document.querySelector('.suggest-menu:not([hidden])') !== null;
      }
      // Ctrl+Enter sends here; Shift+Enter still breaks the line.
      if (event.key === 'Enter' && commandKey(event) && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        void sendNow();
      }
    },
    true,
  );
  element.addEventListener('keydown', (event) => {
    // Esc never closes the task from here. The editor's own keymap marks
    // every Esc as handled, so ask whether a menu was open instead.
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (!menuOpen) onCancel?.();
    menuOpen = false;
  });
  changed();

  return {
    element,
    words,
    focus: () => editor.focus(),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      editor.destroy();
      doc.destroy();
    },
  };
}
