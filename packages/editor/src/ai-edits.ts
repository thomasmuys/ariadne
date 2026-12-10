import type { Editor } from '@tiptap/core';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import * as Y from 'yjs';

/**
 * Origin for edits the AI made to the page. Ctrl+Z undoes them like the
 * user's own; other people's edits stay out of the undo stack.
 */
export const AI_EDIT_ORIGIN = Symbol('ai-edit');

/**
 * Applies a change the AI made as its own undo step, so Ctrl+Z takes back
 * exactly that change and not the typing before it.
 */
export function applyAiUpdate(
  editor: Editor,
  doc: Y.Doc,
  update: Uint8Array,
): void {
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  Y.applyUpdate(doc, update, AI_EDIT_ORIGIN);
  // The editor may answer with a fix of its own, such as an empty line after
  // a list, which it only writes back on its next change. Write it now, so it
  // joins the same undo step, then start a new step for whatever comes next.
  // Done at once: a keystroke queued behind this would otherwise join it.
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr);
  undo?.stopCapturing();
}
