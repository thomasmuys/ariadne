import type { Editor } from '@tiptap/core';
import { yUndoPluginKey } from '@tiptap/y-tiptap';

/**
 * Runs `change` as one step of its own for undo. The Yjs undo manager merges
 * edits made within 500 ms, so without this Ctrl+Z would also take back the
 * typing just before or after it (docs/lessons.md).
 */
export function oneUndoStep<T>(editor: Editor, change: () => T): T {
  const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  const result = change();
  undo?.stopCapturing();
  return result;
}
