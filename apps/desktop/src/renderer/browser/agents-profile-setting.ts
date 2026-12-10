import {
  AGENT_PROFILE_ID,
  type BrowserProfiles,
} from '../../browser-tabs/profiles.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type { PickerChoice } from '../picker/choices.ts';
import { createPicker } from '../picker/picker.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { newerState } from './tab-display.ts';

/** The choices: agents' own profile first, then the user's, in their order. */
export function agentProfileChoices(profiles: BrowserProfiles): PickerChoice[] {
  return [
    { value: AGENT_PROFILE_ID, text: 'Agents’ own profile' },
    ...profiles.profiles.map(({ id, name }) => ({ value: id, text: name })),
  ];
}

/**
 * Settings > Browser's choice of the profile agents' tabs open in: their
 * own signed-out one, or one of the user's, whose sign-ins they then use.
 * Follows changes from other windows and the profile menu; a choice being
 * sent stays shown until main answers.
 */
export function mountAgentsProfileSetting(
  root: HTMLElement,
  api: Pick<
    AriadneBridge,
    'getBrowserProfiles' | 'onBrowserProfiles' | 'browserProfileAction'
  >,
): SettingsPart {
  let state: BrowserProfiles | undefined;
  /** The choice on its way to main, shown over any older state. */
  let pending: string | undefined;
  const picker = createPicker({ className: 'field' });
  picker.id = 'browser-agent-profile';
  picker.disabled = true;
  const note = el('p', { className: 'settings-intro' });
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    el('h3', { className: 'settings-subhead', textContent: 'Agents' }),
    el(
      'div',
      { className: 'settings-field' },
      el('label', { htmlFor: picker.id, textContent: 'Agents browse in' }),
      picker,
    ),
    note,
    message,
  );

  function render(): void {
    if (!state) return;
    picker.setChoices(agentProfileChoices(state));
    // A choice deleted elsewhere while on its way shows what main has.
    const chosen =
      pending !== undefined &&
      (pending === AGENT_PROFILE_ID ||
        state.profiles.some(({ id }) => id === pending))
        ? pending
        : state.agentProfile;
    picker.value = chosen;
    picker.disabled = false;
    const name = state.profiles.find(({ id }) => id === chosen)?.name;
    note.textContent = name
      ? `Tabs that agents open use your ${name} profile, signed in where you are there. A page an agent reads could try to make it act in those accounts.`
      : 'Tabs that agents open use a profile of their own, which starts signed out of every site, so a page an agent reads can’t act in your accounts.';
  }

  picker.addEventListener('change', () => {
    const id = picker.value;
    pending = id;
    message.hidden = true;
    render();
    api.browserProfileAction({ type: 'agent-profile', id }).then(
      () => {
        if (pending === id) pending = undefined;
        render();
      },
      (error: unknown) => {
        // A later choice is on its way: this one's refusal no longer matters.
        if (pending !== id) return;
        pending = undefined;
        message.textContent = errorText(error);
        message.hidden = false;
        render();
      },
    );
  });

  const take = (next: BrowserProfiles) => {
    state = newerState(state, next);
    render();
  };
  api.onBrowserProfiles(take);
  return {
    show: () =>
      void api.getBrowserProfiles().then(take, (error: unknown) => {
        message.textContent = errorText(error);
        message.hidden = false;
      }),
  };
}
