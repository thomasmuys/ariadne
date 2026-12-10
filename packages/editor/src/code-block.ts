import {
  CodeBlockLowlight,
  type CodeBlockLowlightOptions,
} from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import type { CreatePicker, EditorPickerChoice } from './editor-options.ts';

const lowlight = createLowlight(common);

/**
 * Longest code that gets its language guessed; past this it stays plain.
 * Guessing tries every language, and the highlighter redoes every code
 * block on each keystroke in one, so this stays small.
 */
const MAX_GUESSED = 1000;

/**
 * Lowlight, except that guessing the language of a long block (which tries
 * every language, on every keystroke) is skipped.
 */
const highlighter = {
  highlight: lowlight.highlight,
  listLanguages: lowlight.listLanguages,
  registered: lowlight.registered,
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

/**
 * A code block with syntax highlighting and a language picker. Without a
 * language, the highlighter guesses one.
 */
export const CodeBlock = CodeBlockLowlight.extend<
  CodeBlockLowlightOptions & CodeBlockOptions
>({
  addOptions() {
    return {
      ...(this.parent?.() as CodeBlockLowlightOptions),
      createPicker: undefined,
    };
  },

  addNodeView() {
    const { createPicker } = this.options;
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
          return true;
        },
        ignoreMutation: (mutation) =>
          mutation.type !== 'selection' &&
          (bar.contains(mutation.target) ||
            (mutation.type === 'attributes' && mutation.target === code)),
        stopEvent: (event) => bar.contains(event.target as Node),
        destroy: () => editor.off('update', followEditable),
      };
    };
  },
}).configure({
  lowlight: highlighter,
  // Tab indents inside code instead of leaving the editor.
  enableTabIndentation: true,
  tabSize: 2,
});
