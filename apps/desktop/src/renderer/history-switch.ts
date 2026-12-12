import { applyAiUpdate, createPageEditor } from '@ariadne/editor';
import { createHistoryView, type HistoryView } from './history-view.ts';
import { $, type Shell } from './shell.ts';
import { createPicker } from './picker/picker.ts';
import { icon } from './icons.ts';
import { renderDiagram } from './diagrams/diagram-renderer.ts';

export interface HistorySwitchOptions {
  /** A linked page's title, as the page's chips show it. */
  pageTitle(id: string): string | undefined;
  /** Sends the open page's edits, so History lists the latest version. */
  saveNow(): Promise<boolean>;
  hideComments(): void;
}

/**
 * The open page's History in the page's place, and the page header's
 * History button that opens and closes it.
 */
export interface HistorySwitch extends HistoryView {
  /**
   * Opens page `pageId` with its History on version `versionId`, as What
   * it was told does; only the page for null.
   */
  openVersion(pageId: string, versionId: number | null): void;
}

export function createHistorySwitch(
  shell: Shell,
  { pageTitle, saveNow, hideComments }: HistorySwitchOptions,
): HistorySwitch {
  const mainArea = $('main');
  const button = $<HTMLButtonElement>('#open-history');
  const titleInput = $<HTMLTextAreaElement>('#page-title');

  const view = createHistoryView({
    root: $('#history'),
    api: shell.api,
    current: () =>
      shell.current && {
        id: shell.current.id,
        title: titleInput.value,
        doc: shell.current.doc,
      },
    mountPreview: (element, doc, label) => {
      const editor = createPageEditor({
        element,
        doc,
        label,
        pageTitle,
        createPicker,
        drawIcon: icon,
        renderDiagram,
        openPage: (target) => {
          // After the click is handled: leaving History destroys this editor.
          setTimeout(() => {
            shell.focusedId = target;
            shell.showPages();
            shell.run(shell.openPage(target));
          });
        },
      });
      editor.setEditable(false);
      return () => {
        editor.destroy();
        element.replaceChildren();
      };
    },
    pageTitle,
    saveNow,
    applyRestore: (id, update) => {
      // As the AI's changes are: one step that Ctrl+Z takes back.
      const { current } = shell;
      if (current?.id === id) {
        applyAiUpdate(current.editor, current.doc, update);
      }
    },
    onClose: (hadFocus) => {
      if (mainArea.dataset.view === 'history') delete mainArea.dataset.view;
      button.setAttribute('aria-pressed', 'false');
      if (hadFocus) shell.current?.editor.commands.focus();
    },
    onNotice: shell.showNotice,
    onError: shell.showError,
  });

  function show(versionId?: number): void {
    if (!shell.current || !shell.connected) return;
    shell.showPages();
    hideComments();
    mainArea.dataset.view = 'history';
    button.setAttribute('aria-pressed', 'true');
    shell.run(view.show(versionId));
  }

  async function openVersion(
    pageId: string,
    versionId: number | null,
  ): Promise<void> {
    shell.focusedId = pageId;
    shell.showPages(pageId);
    await shell.openPage(pageId);
    if (versionId !== null && shell.current?.id === pageId) show(versionId);
  }

  button.addEventListener('click', () => {
    if (view.visible) view.hide();
    else show();
  });

  return {
    ...view,
    get visible() {
      return view.visible;
    },
    openVersion: (pageId, versionId) =>
      shell.run(openVersion(pageId, versionId)),
  };
}
