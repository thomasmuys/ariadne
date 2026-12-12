import { button, el } from '../dom.ts';

/** A segmented switch of `choices`, pressed by `mark`. */
export function segmented<T extends string>(
  label: string,
  choices: readonly T[],
  names: Record<T, string>,
  choose: (value: T) => void,
) {
  const buttons = choices.map((value) =>
    button(names[value], () => choose(value), { value }),
  );
  const group = el('div', { className: 'segmented' }, ...buttons);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  return {
    group,
    mark(chosen: T) {
      for (const each of buttons)
        each.setAttribute('aria-pressed', String(each.value === chosen));
    },
  };
}
