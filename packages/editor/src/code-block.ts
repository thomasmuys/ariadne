import {
  CodeBlockLowlight,
  type CodeBlockLowlightOptions,
} from '@tiptap/extension-code-block-lowlight';
import { DIAGRAM_LANGUAGE } from '@ariadne/contracts';
import type { Editor, KeyboardShortcutCommand } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { common, createLowlight } from 'lowlight';
import { oneUndoStep } from './undo-step.ts';
import type { CreatePicker, EditorPickerChoice } from './editor-options.ts';
import {
  createDiagramPart,
  enterDiagram,
  type RenderDiagram,
} from './code-diagram.ts';

const lowlight = createLowlight(common);

/**
 * Longest code that gets its language guessed; past this it stays plain.
 * Guessing tries every language, and the highlighter redoes every code
 * block on each keystroke in one, so this stays small.
 */
const MAX_GUESSED = 1000;

/**
 * Lowlight, except that Mermaid counts as plain text and guessing the
 * language of a long block (which tries every language, on every keystroke)
 * is skipped.
 */
const highlighter = {
  // Diagrams stay plain: no highlighter reads Mermaid.
  highlight: (language: string, code: string) =>
    lowlight.highlight(
      language === DIAGRAM_LANGUAGE ? 'plaintext' : language,
      code,
    ),
  listLanguages: lowlight.listLanguages,
  registered: (language: string) =>
    language === DIAGRAM_LANGUAGE || lowlight.registered(language),
  highlightAuto: (code: string) =>
    code.length > MAX_GUESSED
      ? lowlight.highlight('plaintext', code)
      : lowlight.highlightAuto(code),
};

/** The languages the picker offers, by the name stored in the page. */
export const CODE_LANGUAGES: readonly { id: string; label: string }[] = [
  { id: '', label: 'Auto' },
  { id: 'plaintext', label: 'Plain text' },
  { id: 'bash', label: 'Bash' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'csharp', label: 'C#' },
  { id: 'css', label: 'CSS' },
  { id: 'diff', label: 'Diff' },
  { id: 'go', label: 'Go' },
  { id: 'graphql', label: 'GraphQL' },
  { id: 'xml', label: 'HTML / XML' },
  { id: 'ini', label: 'INI / TOML' },
  { id: 'java', label: 'Java' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'json', label: 'JSON' },
  { id: 'kotlin', label: 'Kotlin' },
  { id: 'lua', label: 'Lua' },
  { id: 'markdown', label: 'Markdown' },
  { id: DIAGRAM_LANGUAGE, label: 'Mermaid diagram' },
  { id: 'php', label: 'PHP' },
  { id: 'python', label: 'Python' },
  { id: 'ruby', label: 'Ruby' },
  { id: 'rust', label: 'Rust' },
  { id: 'shell', label: 'Shell session' },
  { id: 'sql', label: 'SQL' },
  { id: 'swift', label: 'Swift' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'yaml', label: 'YAML' },
];

/** What code blocks need from the app. */
export interface CodeBlockOptions {
  /** Makes the language menu. Without it, a block has none. */
  createPicker: CreatePicker | undefined;
  /** Draws Mermaid diagrams. Without it, they show as code. */
  renderDiagram: RenderDiagram | undefined;
}

/** The menu's choices, with `language` added when the list lacks it. */
function languageChoices(language: string): EditorPickerChoice[] {
  const choices = CODE_LANGUAGES.map(({ id, label }) => ({
    value: id,
    text: label,
  }));
  // A language an agent wrote that the list lacks still shows.
  if (!CODE_LANGUAGES.some(({ id }) => id === language)) {
    choices.push({ value: language, text: language });
  }
  return choices;
}

/** The arrow keys, and where each moves the cursor. */
const ARROWS = [
  ['ArrowDown', 'down'],
  ['ArrowRight', 'right'],
  ['ArrowUp', 'up'],
  ['ArrowLeft', 'left'],
] as const;

/** The line that closes a code block in Markdown. */
const FENCE = '```';

/**
 * Ends the code block when its last line, with the cursor at its end, is
 * only a closing ```: that line goes and the cursor moves to a new paragraph
 * below. False when Enter should do what it always does.
 */
export function exitOnFence(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection;
  const block = $from.parent;
  if (!empty || !block.type.spec.code || !editor.isEditable) return false;
  if ($from.parentOffset !== block.content.size) return false;
  const text = block.textContent;
  const lineStart = text.lastIndexOf('\n') + 1;
  if (text.slice(lineStart).trim() !== FENCE) return false;
  // The line break before the fence goes too, unless it is the only line.
  const from = $from.start() + Math.max(lineStart - 1, 0);
  const { tr } = editor.state;
  tr.delete(from, $from.end());
  // An empty paragraph right below (the page's last line) takes the cursor;
  // otherwise a new one goes in.
  const after = tr.mapping.map($from.after());
  const next = tr.doc.nodeAt(after);
  if (next?.type.name !== 'paragraph' || next.content.size > 0) {
    tr.insert(after, editor.schema.nodes.paragraph!.create());
  }
  tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
  oneUndoStep(editor, () => editor.view.dispatch(tr));
  return true;
}

/**
 * A code block with syntax highlighting and a language picker. Without a
 * language, the highlighter guesses one. A closing ``` and Enter end it.
 */
export const CodeBlock = CodeBlockLowlight.extend<
  CodeBlockLowlightOptions & CodeBlockOptions
>({
  addOptions() {
    return {
      ...(this.parent?.() as CodeBlockLowlightOptions),
      createPicker: undefined,
      renderDiagram: undefined,
    };
  },

  addKeyboardShortcuts() {
    const parent = this.parent?.() ?? {};
    return {
      ...parent,
      Enter: (props) =>
        exitOnFence(props.editor) || (parent.Enter?.(props) ?? false),
      // The code of a diagram is hidden until the cursor is in it.
      ...Object.fromEntries(
        ARROWS.map(([key, direction]): [string, KeyboardShortcutCommand] => [
          key,
          (props) =>
            enterDiagram(props.editor, direction) ||
            (parent[key]?.(props) ?? false),
        ]),
      ),
    };
  },

  addNodeView() {
    const { createPicker, renderDiagram } = this.options;
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'code-block';
      // Holds the menu and, while it is open, its list: neither is text.
      const bar = document.createElement('span');
      bar.className = 'code-language-bar';
      bar.contentEditable = 'false';
      const picker = createPicker?.({
        className: 'small code-language',
        label: 'Code language',
      });
      if (picker) bar.append(picker);
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      dom.append(bar, pre);
      const diagram = createDiagramPart({
        editor,
        getPos,
        dom,
        render: renderDiagram,
      });

      let language = '';
      /** Whether the menu has its choices yet. */
      let filled = false;
      /** The unlisted language the menu offers besides the list, if any. */
      let extra: string | undefined;
      /** Shows the language in the menu, but never under an open one. */
      const showLanguage = () => {
        if (!picker || picker.open) return;
        const unlisted = CODE_LANGUAGES.some(({ id }) => id === language)
          ? undefined
          : language;
        // New choices only when they change, so the menu stays put.
        if (!filled || unlisted !== extra) {
          filled = true;
          extra = unlisted;
          picker.setChoices(languageChoices(language));
        }
        picker.value = language;
      };
      const draw = (value: unknown) => {
        language = typeof value === 'string' ? value : '';
        code.className = language ? `language-${language}` : '';
        showLanguage();
      };
      draw(node.attrs.language);
      diagram.follow(node);
      // A read-only page (a history preview) offers no menu to change.
      const followEditable = () => {
        if (picker) picker.disabled = !editor.isEditable;
      };
      followEditable();
      editor.on('update', followEditable);

      picker?.addEventListener('close', showLanguage);
      picker?.addEventListener('change', () => {
        const pos = getPos();
        const refused =
          typeof pos !== 'number' ||
          !editor.isEditable ||
          editor.state.doc.nodeAt(pos)?.type.name !== this.name;
        // A refused pick puts the language back on the button.
        if (refused) {
          showLanguage();
          return;
        }
        editor.view.dispatch(
          editor.state.tr.setNodeAttribute(
            pos,
            'language',
            picker.value || null,
          ),
        );
      });

      return {
        dom,
        contentDOM: code,
        update: (updated) => {
          if (updated.type.name !== this.name) return false;
          const next =
            typeof updated.attrs.language === 'string'
              ? updated.attrs.language
              : '';
          if (next !== language) draw(next);
          diagram.follow(updated);
          return true;
        },
        // The view owns everything but the code's text: its bar, the
        // diagram it adds and takes away, and the classes it sets.
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' &&
          (bar.contains(mutation.target) ||
            diagram.contains(mutation.target) ||
            mutation.target === dom ||
            (mutation.type === 'attributes' && mutation.target === code)),
        stopEvent: (event) =>
          bar.contains(event.target as Node) ||
          diagram.contains(event.target as Node),
        destroy: () => {
          editor.off('update', followEditable);
          diagram.destroy();
        },
      };
    };
  },
}).configure({
  lowlight: highlighter,
  // Tab indents inside code instead of leaving the editor.
  enableTabIndentation: true,
  tabSize: 2,
});
