import type { Property } from '@ariadne/contracts';
import {
  checkFormula,
  formulaSuggestions,
  type FormulaSuggestion,
} from '@ariadne/database';
import { el, uniqueId } from '../dom.ts';
import {
  createSuggestionList,
  type SuggestionList,
} from '../suggestion-list.ts';

/*
 * A formula's words as Add a property and a formula's menu take them
 * (#913): a field that offers functions and properties as you type (Ctrl+
 * Space for all of them), and says under it what the formula gives, or in
 * plain words what is wrong with it. It checks with the same rules the
 * host stores formulas by, so what it accepts the host takes.
 */

export interface FormulaFieldOptions {
  /** The database's properties, which the formula reads. */
  own(): readonly Property[];
  /** The formula's own id and name, once known: it can't read itself. */
  self?: () => { id: string; name: string };
  /** The words to start from. */
  value?: string | undefined;
  /** Enter with no suggestion picked: add or save. */
  submit(): void;
}

export interface FormulaField {
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
  /** The words as typed. */
  value(): string;
  /** What is wrong with the words, said under the field; undefined when nothing. */
  check(): string | undefined;
  focus(): void;
  /** Hides the suggestions and drops any on their way. */
  close(): void;
}

/** What the line under the field says each type comes to. */
const GIVES = {
  number: 'Gives a number.',
  text: 'Gives text.',
  checkbox: 'Gives a checkbox: true or false.',
  date: 'Gives a date.',
} as const;

interface KeyContext {
  list: HTMLElement;
  suggestions: SuggestionList<FormulaSuggestion>;
  choose(item: FormulaSuggestion): void;
  submit(): void;
  /** The next look lists everything. */
  askAll(): void;
}

/** Tab takes the picked suggestion, or the first; false when none shows. */
function takeSuggestion({ suggestions, choose }: KeyContext): boolean {
  if (!suggestions.highlighted()) suggestions.move(1);
  const item = suggestions.highlighted();
  if (item) choose(item);
  return item !== undefined;
}

/**
 * The field's keys: arrows move in the suggestions, Ctrl+Space lists them
 * all, Tab and Enter take one, Enter alone submits, and Escape closes only
 * the list while it shows.
 */
function onKey(event: KeyboardEvent, context: KeyContext): void {
  const { list, suggestions } = context;
  const open = !context.list.hidden;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (suggestions.move(event.key === 'ArrowDown' ? 1 : -1)) {
      event.preventDefault();
    }
  } else if (event.key === ' ' && event.ctrlKey) {
    event.preventDefault();
    context.askAll();
    suggestions.update(true);
  } else if (event.key === 'Tab' && open) {
    if (takeSuggestion(context)) event.preventDefault();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const item = list.hidden ? undefined : suggestions.highlighted();
    if (item) context.choose(item);
    else {
      suggestions.close();
      context.submit();
    }
  } else if (event.key === 'Escape' && open) {
    // Only the list closes; the menu stays.
    event.preventDefault();
    suggestions.close();
  }
}

export function createFormulaField(options: FormulaFieldOptions): FormulaField {
  const input = el('input', {
    className: 'field small formula-input',
    type: 'text',
    value: options.value ?? '',
    placeholder: 'prop("Price") * prop("Quantity")',
    spellcheck: false,
  });
  input.setAttribute('aria-label', 'Formula');
  input.setAttribute('autocomplete', 'off');
  const list = el('ul', {
    id: uniqueId('formula-suggestions'),
    className: 'menu formula-suggestions',
  });
  const note = el('p', {
    className: 'formula-note',
    id: uniqueId('formula-note'),
  });
  note.setAttribute('aria-live', 'polite');
  input.setAttribute('aria-describedby', note.id);
  let all = false;
  let shown: { from: number; to: number } = { from: 0, to: 0 };

  function choose(item: FormulaSuggestion): void {
    const { from, to } = shown;
    input.value =
      input.value.slice(0, from) + item.insert + input.value.slice(to);
    const caret = from + item.caret;
    input.setSelectionRange(caret, caret);
    suggestions.close();
    check();
  }

  const suggestions = createSuggestionList<FormulaSuggestion>({
    input,
    list,
    suggest() {
      const self = options.self?.();
      const found = formulaSuggestions(
        input.value,
        input.selectionStart ?? input.value.length,
        options.own(),
        { self: self?.id ?? '', all },
      );
      all = false;
      shown = found ?? { from: 0, to: 0 };
      return found?.items ?? [];
    },
    draw: (item) => [
      el('span', {
        className: 'formula-suggestion-name',
        textContent: item.label,
      }),
      el('span', {
        className: 'formula-suggestion-detail',
        textContent: item.detail,
      }),
    ],
    choose,
  });

  function check(): string | undefined {
    const words = input.value;
    if (words.trim() === '') {
      note.textContent =
        'Read the row’s properties with prop("Name"). Ctrl+Space lists what you can use.';
      note.classList.remove('formula-problem');
      input.removeAttribute('aria-invalid');
      return 'Write the formula, like prop("Price") * 2.';
    }
    const self = options.self?.();
    const found = checkFormula(
      options.own(),
      words,
      self?.id ?? '',
      self?.name,
    );
    const problem = 'problem' in found ? found.problem : undefined;
    note.textContent = problem ?? GIVES['type' in found ? found.type : 'text'];
    note.classList.toggle('formula-problem', problem !== undefined);
    if (problem) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    return problem;
  }

  input.addEventListener('input', () => {
    check();
    suggestions.update();
  });
  input.addEventListener('keydown', (event) => {
    onKey(event, {
      list,
      suggestions,
      choose,
      submit: options.submit,
      askAll: () => {
        all = true;
      },
    });
  });
  input.addEventListener('blur', () => suggestions.close());
  check();

  const element = el(
    'div',
    { className: 'formula-field' },
    el('div', { className: 'formula-input-box' }, input, list),
    note,
  );
  return {
    element,
    input,
    value: () => input.value.trim(),
    check,
    focus: () => input.focus(),
    close: () => suggestions.close(),
  };
}
