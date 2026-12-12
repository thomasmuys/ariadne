import type { AriadneBridge } from '../../../ipc.ts';
import { button, el } from '../../dom.ts';
import { commandKey, isMac } from '../../shell.ts';
import {
  createDraftAttachments,
  type DraftAttachments,
} from './draft-attachments.ts';
import {
  createMentionMenu,
  type MentionMenu,
  type PromptOptions,
} from './mention-menu.ts';

/** What the file picker offers: pictures, PDFs and text. */
const ACCEPT =
  'image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,.md,.csv,.json,.yaml,.yml,.toml,.log,.ts,.js,.py';

export interface ComposerAttach {
  readonly attachments: DraftAttachments;
  readonly mention: MentionMenu;
  /** Attach, which opens the file picker, and the picker itself. */
  readonly controls: HTMLElement[];
  /** Handles a key in the question box; true when it was used. */
  key(event: KeyboardEvent): boolean;
}

/** Whether a drag carries files from outside the window. */
const carriesFiles = (event: DragEvent) =>
  event.dataTransfer?.types.includes('Files') === true;

/**
 * Attaching to a question: Attach (Ctrl+U) picks files, files and pictures
 * dropped on the question box or pasted into it are attached, `@`
 * picks a page, task, conversation or file of the project's shared folder,
 * and Backspace in an empty box removes
 * the last one. A paste that carries text pastes the
 * text: office apps put a picture of it beside the words.
 */
export function createComposerAttach({
  api,
  input,
  area,
  onChange,
  projectId = () => undefined,
  prompts,
}: {
  api: Pick<AriadneBridge, 'call'>;
  input: HTMLTextAreaElement;
  /** Where files can be dropped. */
  area: HTMLElement;
  onChange(): void;
  /** The chat's project, whose shared files `@` attaches too. */
  projectId?: () => string | undefined;
  prompts?: PromptOptions | undefined;
}): ComposerAttach {
  const attachments = createDraftAttachments({
    api,
    onChange,
    focusInput: () => input.focus(),
  });
  const mention = createMentionMenu({
    api,
    input,
    projectId,
    prompts,
    pick: (hit) => {
      if (hit.kind !== 'shared') attachments.addItem(hit);
      // From the project it was found in, even if the chat moved since.
      else
        attachments.addFiles([
          { projectId: hit.projectId, path: hit.id, name: hit.name },
        ]);
    },
  });
  const picker = el('input', { type: 'file', multiple: true, accept: ACCEPT });
  picker.hidden = true;
  picker.tabIndex = -1;
  picker.addEventListener('change', () => {
    attachments.addFiles([...(picker.files ?? [])]);
    picker.value = '';
    input.focus();
  });
  const keys = isMac() ? '⌘U' : 'Ctrl+U';
  const attach = button('Attach', () => picker.click(), {
    className: 'quiet small chat-attach',
    title: `Attach files or pictures (${keys}); type @ to attach a page, task, conversation or shared file`,
  });
  attach.setAttribute('aria-keyshortcuts', isMac() ? 'Meta+U' : 'Control+U');

  input.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    if (!data || data.getData('text/plain')) return;
    const files = [...data.files];
    if (files.length === 0) return;
    event.preventDefault();
    attachments.addFiles(files);
  });
  area.addEventListener('dragover', (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    area.dataset['dropping'] = '';
  });
  area.addEventListener('dragleave', (event) => {
    if (!area.contains(event.relatedTarget as Node | null))
      delete area.dataset['dropping'];
  });
  area.addEventListener('drop', (event) => {
    delete area.dataset['dropping'];
    if (!carriesFiles(event)) return;
    event.preventDefault();
    attachments.addFiles([...(event.dataTransfer?.files ?? [])]);
    input.focus();
  });

  return {
    attachments,
    mention,
    controls: [attach, picker],
    key(event) {
      if (mention.key(event)) return true;
      if (
        commandKey(event) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'u'
      ) {
        picker.click();
        return true;
      }
      if (event.key === 'Backspace' && !event.repeat && input.value === '')
        return attachments.removeLast();
      return false;
    },
  };
}
