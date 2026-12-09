import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';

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

/**
 * A code block with syntax highlighting and a language picker. Without a
 * language, the highlighter guesses one.
 */
export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'code-block';
      const picker = document.createElement('select');
      picker.className = 'code-language';
      picker.contentEditable = 'false';
      picker.setAttribute('aria-label', 'Code language');
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      dom.append(picker, pre);

      let language = '';
      const draw = (value: unknown) => {
        language = typeof value === 'string' ? value : '';
        code.className = language ? `language-${language}` : '';
        const known = CODE_LANGUAGES.some(({ id }) => id === language);
        // A language an agent wrote that the list lacks still shows.
        const options = known
          ? CODE_LANGUAGES
          : [...CODE_LANGUAGES, { id: language, label: language }];
        picker.replaceChildren(
          ...options.map(({ id, label }) => {
            const option = document.createElement('option');
            option.value = id;
            option.textContent = label;
            return option;
          }),
        );
        picker.value = language;
      };
      draw(node.attrs.language);

      picker.addEventListener('change', () => {
        const pos = getPos();
        if (typeof pos !== 'number' || !editor.isEditable) return;
        if (editor.state.doc.nodeAt(pos)?.type.name !== this.name) return;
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
          (picker.contains(mutation.target) ||
            (mutation.type === 'attributes' && mutation.target === code)),
        stopEvent: (event) => picker.contains(event.target as Node),
      };
    };
  },
}).configure({
  lowlight: highlighter,
  // Tab indents inside code instead of leaving the editor.
  enableTabIndentation: true,
  tabSize: 2,
});
