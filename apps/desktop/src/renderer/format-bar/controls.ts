import {
  BLOCK_KINDS,
  blockKind,
  canTurnInto,
  FORMAT_MARKS,
  keyLabel,
  LINK_KEY,
  toggleFormat,
  turnInto,
  type BlockKind,
  type Editor,
  type FormatMark,
} from '@ariadne/editor';
import { button, el } from '../dom.ts';
import { setIcon, type IconName } from '../icons.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import { didAction } from '../tips/actions.ts';
import { ASK_AI_KEY } from './keys.ts';
import { createLinkField } from './link-field.ts';

/** A button after the formatting, such as Make task, for one editor. */
export interface SelectionAction {
  readonly text: string;
  /** Its tooltip, with its key. */
  readonly title: string;
  /** Whether it shows now (Make task needs the host). */
  available(): boolean;
  run(): void;
}

/** What each mark's button shows: a letter, or a line icon. */
const GLYPHS: Record<FormatMark['id'], string | { icon: IconName }> = {
  bold: 'B',
  italic: 'I',
  strike: 'S',
  code: { icon: 'code' },
  highlight: { icon: 'highlight' },
};

/** The key as `aria-keyshortcuts` names it. */
function ariaKeys(key: string, mac: boolean): string {
  return key
    .replace('Mod', mac ? 'Meta' : 'Control')
    .replace(
      /-([a-z])$/,
      (_match, letter: string) => `-${letter.toUpperCase()}`,
    )
    .replaceAll('-', '+');
}

/** A button named `label`, whose tooltip names its key. */
function keyedButton(
  label: string,
  key: string,
  mac: boolean,
  onClick: () => void,
): HTMLButtonElement {
  const element = button('', onClick, {
    className: 'icon square format-button',
  });
  element.setAttribute('aria-label', label);
  element.setAttribute('aria-keyshortcuts', ariaKeys(key, mac));
  element.title = `${label} (${keyLabel(key)})`;
  // The selection stays in the editor while the mouse presses.
  element.addEventListener('mousedown', (event) => event.preventDefault());
  return element;
}

export interface ControlsOptions {
  /** The editor the bar is showing for. */
  editor(): Editor | undefined;
  /** Ask AI, first in the row, when the bar offers it. */
  askAi?: { open(): void; available(): boolean } | undefined;
  /** Opens the link field over the selection. */
  openLink(): void;
  /** Puts the focus back in the editor, its selection kept. */
  backToEditor(): void;
  mac: boolean;
}

export interface Controls {
  /** The row of buttons. */
  readonly row: HTMLElement;
  /** The link field, shown in the row's place. */
  readonly linkForm: HTMLFormElement;
  /** Shows the actions for the editor the bar is now showing for. */
  setActions(actions: readonly SelectionAction[]): void;
  /** Marks the marks and block the selection has; hides missing actions. */
  refresh(editor: Editor): void;
  /**
   * Shows the link field in the row's place, filled from the link the
   * selection is in, and focuses it.
   */
  showLink(editor: Editor): void;
  /** Shows the row of buttons again. */
  showRow(): void;
}

/** The marks, Link, Turn into and the actions, and the link field. */
export function createControls(options: ControlsOptions): Controls {
  const { editor, mac } = options;
  const markButtons = createMarkButtons(editor, mac);
  const linkButton = keyedButton('Link', LINK_KEY, mac, () => {
    didAction('format-bar-used');
    options.openLink();
  });
  setIcon(linkButton, 'link', 'Link', keyLabel(LINK_KEY));
  linkButton.setAttribute('aria-pressed', 'false');

  const turnPicker = createTurnInto(editor);
  const ask = createAskButton(options);

  const actionsGroup = el('span', { className: 'format-actions' });
  let actions: readonly {
    action: SelectionAction;
    element: HTMLButtonElement;
  }[] = [];

  const row = el(
    'div',
    { className: 'format-row' },
    ...ask,
    ...markButtons.map(({ element }) => element),
    linkButton,
    el('span', { className: 'format-divider' }),
    turnPicker,
    actionsGroup,
  );

  const link = createLinkField({
    editor,
    backToEditor: options.backToEditor,
  });

  return {
    row,
    linkForm: link.form,
    setActions(list) {
      actions = list.map((action) => ({
        action,
        element: button(action.text, () => action.run(), {
          className: 'format-action quiet',
          title: action.title,
        }),
      }));
      for (const { element } of actions) {
        element.addEventListener('mousedown', (event) =>
          event.preventDefault(),
        );
      }
      actionsGroup.replaceChildren(...actions.map(({ element }) => element));
    },
    refresh(current) {
      for (const { mark, element } of markButtons) {
        element.setAttribute('aria-pressed', String(current.isActive(mark.id)));
        element.disabled = !current.can().toggleMark(mark.id);
      }
      linkButton.setAttribute('aria-pressed', String(current.isActive('link')));
      linkButton.disabled = !current.can().setMark('link');
      for (const part of ask) part.hidden = !options.askAi?.available();
      refreshTurnInto(turnPicker, current);
      let shown = 0;
      for (const { action, element } of actions) {
        element.hidden = !action.available();
        if (!element.hidden) shown += 1;
      }
      actionsGroup.hidden = shown === 0;
    },
    showLink(current) {
      link.fill(current);
      row.hidden = true;
      link.form.hidden = false;
      link.input.focus();
    },
    showRow() {
      row.hidden = false;
      link.form.hidden = true;
    },
  };
}

/** A button per mark, which turns it on or off over the selection. */
function createMarkButtons(
  editor: () => Editor | undefined,
  mac: boolean,
): { mark: FormatMark; element: HTMLButtonElement }[] {
  return FORMAT_MARKS.map((mark) => {
    const element = keyedButton(mark.label, mark.key, mac, () => {
      const current = editor();
      if (!current) return;
      toggleFormat(current, mark.id);
      didAction('format-bar-used');
    });
    element.dataset.mark = mark.id;
    const glyph = GLYPHS[mark.id];
    if (typeof glyph === 'string') element.textContent = glyph;
    else setIcon(element, glyph.icon, mark.label, keyLabel(mark.key));
    element.setAttribute('aria-pressed', 'false');
    return { mark, element };
  });
}

/** Turn into: the selection's block, and what it can become. */
function createTurnInto(editor: () => Editor | undefined): Picker {
  const picker = createPicker({
    className: 'field small format-turn',
    placeholder: 'Turn into',
    label: 'Turn into',
  });
  picker.title = 'Turn into a heading, list or quote';
  picker.addEventListener('change', () => {
    const current = editor();
    if (!current || !picker.value) return;
    turnInto(current, picker.value as BlockKind);
    didAction('format-bar-used');
  });
  return picker;
}

/** Shows the selection's block in Turn into, and what it can become. */
function refreshTurnInto(picker: Picker, editor: Editor): void {
  if (picker.open) return;
  picker.setChoices(
    BLOCK_KINDS.map(({ id, label }) =>
      canTurnInto(editor, id)
        ? { value: id, text: label }
        : {
            value: id,
            text: label,
            disabled: true,
            title: 'Table cells hold only text.',
          },
    ),
  );
  picker.value = blockKind(editor) ?? '';
}

/** Ask AI and the divider after it; none when the bar offers no Ask AI. */
function createAskButton({ askAi, mac }: ControlsOptions): HTMLElement[] {
  if (!askAi) return [];
  const element = button('Ask AI', () => askAi.open(), {
    className: 'quiet format-action format-ask',
    title: `Ask AI to rewrite the selected text (${keyLabel(ASK_AI_KEY)})`,
  });
  element.setAttribute('aria-keyshortcuts', ariaKeys(ASK_AI_KEY, mac));
  // The selection stays in the editor while the mouse presses.
  element.addEventListener('mousedown', (event) => event.preventDefault());
  return [element, el('span', { className: 'format-divider' })];
}
