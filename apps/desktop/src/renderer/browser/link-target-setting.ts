import type { LinkTarget } from '../../browser-tabs/link-target.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPicker } from '../picker/picker.ts';
import type { SettingsPart } from '../settings/settings-section.ts';

const CHOICES: readonly { value: LinkTarget; text: string }[] = [
  { value: 'ariadne', text: 'Ariadne’s browser' },
  { value: 'system', text: 'Your default browser' },
];

const NOTES: Record<LinkTarget, string> = {
  ariadne:
    'Web links you click in pages, tasks, mail, the assistant and Help open in a new tab of Ariadne’s browser. Signing in to mail accounts and AI tools still opens your default browser.',
  system:
    'Web links you click in pages, tasks, mail, the assistant and Help open in your computer’s default browser.',
};

/**
 * Settings > Browser's choice of where web links open: Ariadne's own tabs or
 * the system browser. Follows changes from other windows; a choice being
 * sent stays shown until main answers.
 */
export function mountLinkTargetSetting(
  root: HTMLElement,
  api: Pick<AriadneBridge, 'getLinkTarget' | 'onLinkTarget' | 'setLinkTarget'>,
): SettingsPart {
  let saved: LinkTarget | undefined;
  /** The choice on its way to main, shown over what main last said. */
  let pending: LinkTarget | undefined;
  const picker = createPicker({ className: 'field' });
  picker.id = 'browser-link-target';
  picker.setChoices(CHOICES);
  picker.disabled = true;
  const note = el('p', { className: 'settings-intro' });
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    el('h3', { className: 'settings-subhead', textContent: 'Links' }),
    el(
      'div',
      { className: 'settings-field' },
      el('label', { htmlFor: picker.id, textContent: 'Open web links in' }),
      picker,
    ),
    note,
    message,
  );

  function render(): void {
    const shown = pending ?? saved;
    if (!shown) return;
    picker.value = shown;
    picker.disabled = false;
    note.textContent = NOTES[shown];
  }

  const fail = (error: unknown) => {
    message.textContent = errorText(error);
    message.hidden = false;
  };

  picker.addEventListener('change', () => {
    const target = CHOICES.find(({ value }) => value === picker.value)?.value;
    if (!target) return;
    pending = target;
    message.hidden = true;
    render();
    api.setLinkTarget(target).then(
      () => {
        if (pending !== target) return;
        pending = undefined;
        saved = target;
        render();
      },
      (error: unknown) => {
        // A later choice is on its way: this one's refusal no longer matters.
        if (pending !== target) return;
        pending = undefined;
        fail(error);
        render();
      },
    );
  });

  // Changes reach a window in order, so the last one in is main's choice.
  api.onLinkTarget((target) => {
    saved = target;
    render();
  });
  return {
    show: () =>
      void api.getLinkTarget().then((target) => {
        // A change pushed meanwhile is newer than this answer.
        saved ??= target;
        render();
      }, fail),
  };
}
