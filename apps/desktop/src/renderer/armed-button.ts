import { el } from './dom.ts';

/** How long a button stays armed for its second press. */
const ARM_MS = 3000;

/**
 * Makes `button` act only on a second press within a few seconds: the first
 * press arms it (`data-armed`, `armedText`), and it disarms by itself, or when
 * the focus leaves it. `armedLabel` names it for screen readers while armed.
 */
export function armOnce(
  button: HTMLButtonElement,
  {
    armedText,
    armedLabel,
    onConfirm,
  }: { armedText: string; armedLabel?: string; onConfirm: () => void },
): void {
  const text = button.textContent;
  const label = button.getAttribute('aria-label');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    clearTimeout(timer);
    timer = undefined;
    button.dataset.armed = 'false';
    button.textContent = text;
    if (label === null) button.removeAttribute('aria-label');
    else button.setAttribute('aria-label', label);
  };
  button.addEventListener('click', () => {
    if (timer === undefined) {
      button.dataset.armed = 'true';
      button.textContent = armedText;
      if (armedLabel) button.setAttribute('aria-label', armedLabel);
      timer = setTimeout(disarm, ARM_MS);
      return;
    }
    disarm();
    onConfirm();
  });
  button.addEventListener('blur', disarm);
}

/**
 * A quiet button, Delete unless `verb` says otherwise, that acts on its
 * second press (`armOnce`); `name` is what it deletes, for screen readers.
 */
export function deleteButton(
  name: string,
  onConfirm: () => void,
  verb = 'Delete',
): HTMLButtonElement {
  const element = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: verb,
  });
  element.setAttribute('aria-label', `${verb} ${name}`);
  armOnce(element, {
    armedText: `Confirm ${verb.toLowerCase()}`,
    armedLabel: `Confirm ${verb.toLowerCase()} ${name}`,
    onConfirm,
  });
  return element;
}
