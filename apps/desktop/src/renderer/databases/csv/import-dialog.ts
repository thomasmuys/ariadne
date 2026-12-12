import {
  CSV_TYPES,
  PROPERTY_TYPE_NAMES,
  type CsvPreview,
  type CsvType,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { modalDialog, setOthersInert } from '../../modal.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';

/*
 * Importing a CSV file as a database (#914): the file's columns, each
 * with the type its values suggest, which the user can change or leave
 * out, and the new database's name. The first column becomes the titles.
 */

/** A column's picker value for "leave it out". */
const LEAVE_OUT = 'skip';

const TYPE_CHOICES = [
  ...CSV_TYPES.map((type) => ({
    value: type,
    text: PROPERTY_TYPE_NAMES[type],
  })),
  { value: LEAVE_OUT, text: 'Leave out' },
];

/** What the user chose: the name, and each column's type or null. */
export interface CsvChoice {
  title: string;
  types: (CsvType | null)[];
}

const plural = (count: number, word: string) =>
  `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;

/** The import's dialog; `open` shows it and runs the import asked for. */
export class CsvImportDialog {
  readonly element: HTMLElement;
  #title = el('h2', {
    className: 'dialog-title',
    id: 'csv-import-title',
    textContent: 'Import CSV',
    tabIndex: -1,
  });
  #name = el('input', { className: 'field', type: 'text', id: 'csv-name' });
  #summary = el('p', { className: 'csv-import-summary' });
  #columns = el('div', { className: 'csv-import-columns', role: 'list' });
  #problem = el('p', { className: 'csv-import-problem', role: 'alert' });
  #import = button('Import', () => this.#submit(), { className: 'primary' });
  #cancel = button('Cancel', () => this.close());
  #pickers: Picker[] = [];
  #run: ((choice: CsvChoice) => Promise<void>) | undefined;
  #opener: HTMLElement | null = null;

  constructor() {
    this.#name.maxLength = 500;
    this.#name.setAttribute('aria-label', 'Database name');
    this.#name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.#submit();
    });
    const name = el(
      'label',
      { className: 'csv-import-name' },
      el('span', {}, 'Name'),
      this.#name,
    );
    this.element = modalDialog(
      this.#title.id,
      this.#title,
      name,
      this.#summary,
      this.#columns,
      this.#problem,
      el('div', { className: 'dialog-actions' }, this.#cancel, this.#import),
    );
    this.element.firstElementChild?.classList.add('csv-import-dialog');
    this.element.addEventListener('click', (event) => {
      if (event.target === this.element) this.close();
    });
    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      this.close();
    });
  }

  /**
   * Shows `preview` of file `name`; Import runs `run` with the choice and
   * closes once it is done, or says why it failed and stays open.
   */
  open(
    name: string,
    preview: CsvPreview,
    run: (choice: CsvChoice) => Promise<void>,
  ): void {
    this.close();
    this.#opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.#name.value = name;
    const [first, ...rest] = preview.columns;
    this.#summary.textContent =
      `${plural(preview.rows, 'row')}. ` +
      `“${first?.name ?? 'Column 1'}” becomes the rows’ titles` +
      (rest.length > 0 ? '; choose a type for each other column.' : '.') +
      (preview.leftOut > 0
        ? ` ${plural(preview.leftOut, 'row')} past ${plural(preview.rows, 'row')} are left out.`
        : '');
    this.#pickers = rest.map((column) =>
      createPicker({
        className: 'field small',
        choices: TYPE_CHOICES,
        value: column.type,
        label: `Type of ${column.name}`,
      }),
    );
    this.#columns.replaceChildren(
      ...rest.map((column, at) =>
        el(
          'div',
          { className: 'csv-import-column', role: 'listitem' },
          el('span', { className: 'csv-import-column-name' }, column.name),
          this.#pickers[at]!,
          el(
            'span',
            { className: 'csv-import-samples' },
            column.samples.join(' · ') || 'Empty',
          ),
        ),
      ),
    );
    this.#columns.hidden = rest.length === 0;
    this.#say(undefined);
    this.#busy(false);
    this.element.hidden = false;
    setOthersInert(this.element, true);
    this.#name.focus();
    this.#name.select();
    this.#run = run;
  }

  /** Says why the import failed, keeping the dialog open; none clears it. */
  #say(problem: string | undefined): void {
    this.#problem.textContent = problem ?? '';
    this.#problem.hidden = problem === undefined;
  }

  /** Shows the import under way: Import says so and can't be pressed. */
  #busy(busy: boolean): void {
    this.#import.disabled = this.#cancel.disabled = busy;
    this.#import.textContent = busy ? 'Importing…' : 'Import';
    this.element.setAttribute('aria-busy', String(busy));
  }

  /** Whether the dialog shows. */
  get showing(): boolean {
    return !this.element.hidden;
  }

  /**
   * Closes the dialog, focus back where it was. Not while an import runs:
   * it would open the new database under whatever the user went on to.
   */
  close(): void {
    if (this.element.hidden || this.#import.disabled) return;
    this.#hide();
    this.#opener?.focus();
  }

  #hide(): void {
    this.#run = undefined;
    this.element.hidden = true;
    setOthersInert(this.element, false);
  }

  #submit(): void {
    const run = this.#run;
    if (this.#import.disabled || !run) return;
    const types = this.#pickers.map((picker) =>
      picker.value === LEAVE_OUT ? null : (picker.value as CsvType),
    );
    this.#say(undefined);
    this.#busy(true);
    run({ title: this.#name.value.trim(), types }).then(
      // The new database takes the focus.
      () => {
        if (this.#run === run) this.#hide();
      },
      (error: unknown) => {
        if (this.#run !== run) return;
        this.#busy(false);
        this.#say(
          error instanceof Error ? errorText(error) : 'Something went wrong.',
        );
        this.#import.focus();
      },
    );
  }
}
