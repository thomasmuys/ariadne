import { PROMPT_CURSOR, type AssistantPrompt } from '@ariadne/contracts';

/** Replace just the slash and filter. Keep the rest of the draft and the
 * textarea's own undo history, including when a prompt spans several lines. */
export function insertPrompt(
  input: HTMLTextAreaElement,
  start: number,
  prompt: AssistantPrompt,
): void {
  const text = prompt.text.replace(PROMPT_CURSOR, '');
  const mark = prompt.text.indexOf(PROMPT_CURSOR);
  input.focus();
  input.setSelectionRange(start, input.selectionEnd);
  // Only insertText keeps native Ctrl+Z in Chromium.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- see above
  if (!document.execCommand('insertText', false, text))
    input.setRangeText(text);
  const caret = start + (mark < 0 ? text.length : mark);
  input.setSelectionRange(caret, caret);
}
