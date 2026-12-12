import {
  linkedDatabase,
  ROLLUP_FUNCTION_NAMES,
  TITLE_FIELD,
  type Property,
  type RollupFunction,
  type RollupInput,
} from '@ariadne/contracts';
import {
  canBeRolledUp,
  fieldOf,
  rollupFunctionsFor,
  type Field,
} from '@ariadne/database';
import { el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import { createPicker } from '../picker/picker.ts';

/*
 * What a rollup reads and does (#1140), as Add a property and a rollup's
 * menu pick it: a relation of the database, a property of the rows it
 * links (their title, or for any task and any page only that) and a
 * function. A project's tasks read their properties too (#1166).
 * Picking a relation asks the host for its database's properties.
 */

export interface RollupFieldsOptions {
  /** The database's own properties, whose relations a rollup reads. */
  own: readonly Property[];
  /** The properties of a database a relation links. */
  related(databaseId: string): Promise<Property[]>;
  /** The set-up to start from; the first relation and its title if none. */
  value?: RollupInput | undefined;
  /** Says what went wrong reading a related database. */
  showError(error: unknown): void;
}

export interface RollupFields {
  readonly element: HTMLElement;
  /** The set-up as picked, or undefined while it can't be one. */
  input(): RollupInput | undefined;
  /** Calls `listener` when the user picks something new. */
  onChange(listener: (input: RollupInput) => void): void;
  /** The pickers' answers still on their way are dropped. */
  close(): void;
}

const TITLE: Field = {
  id: TITLE_FIELD,
  name: 'Title',
  type: 'text',
  options: {},
};

/** Says the property a rollup read was deleted or changed. */
const GONE =
  'The property this rollup read is gone. Pick another to show values again.';

/** Says a rollup needs a relation first. */
const NO_RELATION = 'Add a relation first: a rollup sums up the rows it links.';

const line = (label: string, control: HTMLElement) =>
  el(
    'label',
    { className: 'property-menu-line' },
    el('span', { className: 'property-menu-label', textContent: label }),
    control,
  );

/** The title, then the related properties a rollup can read. */
function readable(read: readonly Property[]): Field[] {
  return [
    TITLE,
    ...read.flatMap((p) => {
      const field = canBeRolledUp(p) && fieldOf(read, p.id);
      return field && rollupFunctionsFor(field).length > 0 ? [field] : [];
    }),
  ];
}

export function createRollupFields(options: RollupFieldsOptions): RollupFields {
  const relations = options.own.filter((p) => p.type === 'relation');
  const relation = createPicker({
    className: 'field small',
    label: 'Relation',
    value: options.value?.relationId ?? relations[0]?.id ?? '',
    choices: relations.map((p) => ({ value: p.id, text: p.name })),
  });
  const property = createPicker({
    className: 'field small',
    label: 'Property',
    value: options.value?.propertyId ?? TITLE_FIELD,
    choices: [{ value: TITLE_FIELD, text: 'Title' }],
  });
  const fn = createPicker({
    className: 'field small',
    label: 'Calculate',
    value: options.value?.function ?? 'count',
    choices: [],
  });
  const note = el('p', {
    className: 'property-menu-note',
    textContent: NO_RELATION,
  });
  note.hidden = relations.length > 0;
  let open = true;
  const loads = latestAnswer(() => open);
  let fields: Field[] = [TITLE];
  /** The set-up to show once the related properties are in. */
  let wanted = options.value;
  const listeners = new Set<(input: RollupInput) => void>();

  function fillFunctions(): void {
    const target = fields.find((f) => f.id === property.value) ?? TITLE;
    fn.setChoices(
      rollupFunctionsFor(target).map((value) => ({
        value,
        text: ROLLUP_FUNCTION_NAMES[value],
      })),
    );
  }

  /** The related rows' properties a rollup can read, title first. */
  async function fillProperties(): Promise<void> {
    const picked = relations.find((p) => p.id === relation.value);
    const linked = linkedDatabase(picked?.options.relation);
    const asked = loads.ask();
    let read: Property[] = [];
    if (linked !== undefined) {
      property.setAttribute('aria-busy', 'true');
      try {
        read = await options.related(linked);
      } catch (error) {
        if (!asked.stale()) options.showError(error);
      } finally {
        if (!asked.stale()) property.removeAttribute('aria-busy');
      }
    }
    if (asked.stale()) return;
    fields = readable(read);
    property.setChoices(fields.map((f) => ({ value: f.id, text: f.name })));
    const gone = wanted && !fields.some((f) => f.id === wanted?.propertyId);
    if (wanted && !gone) property.value = wanted.propertyId;
    fillFunctions();
    if (wanted && !gone) fn.value = wanted.function;
    note.textContent = gone ? GONE : NO_RELATION;
    note.hidden = !gone && relations.length > 0;
    wanted = undefined;
  }

  const input = (): RollupInput | undefined =>
    relation.value && fn.value
      ? {
          relationId: relation.value,
          propertyId: property.value,
          function: fn.value as RollupFunction,
        }
      : undefined;
  const changed = () => {
    const now = input();
    if (now) for (const listener of listeners) listener(now);
  };
  relation.addEventListener('change', () => {
    wanted = undefined;
    property.value = TITLE_FIELD;
    void fillProperties().then(changed);
  });
  property.addEventListener('change', () => {
    wanted = undefined;
    fillFunctions();
    changed();
  });
  fn.addEventListener('change', () => {
    wanted = undefined;
    changed();
  });
  fillFunctions();
  void fillProperties();

  const element = el(
    'div',
    { className: 'rollup-fields' },
    note,
    line('Relation', relation),
    line('Property', property),
    line('Calculate', fn),
  );
  for (const control of [relation, property, fn]) {
    control.toggleAttribute('disabled', relations.length === 0);
  }
  return {
    element,
    input,
    onChange: (listener) => listeners.add(listener),
    close() {
      open = false;
    },
  };
}
