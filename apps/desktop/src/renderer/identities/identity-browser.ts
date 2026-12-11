import type { Identity, IdentitySetup } from '@ariadne/contracts';
import {
  AGENT_PROFILE_ID,
  type BrowserProfiles,
} from '../../browser-tabs/profiles.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import type { PickerChoice } from '../picker/choices.ts';
import { createPicker } from '../picker/picker.ts';
import { identitySetup } from './identity-setup.ts';

/**
 * The browser part of an identity in Settings › Identities: the profile
 * the tabs its runs' agents open use, so Work's agents browse signed in to
 * the Work accounts. Empty follows Settings › Browser.
 */

/** The name Settings › Browser's choice goes by. */
function settingName(profiles: BrowserProfiles | undefined): string {
  const id = profiles?.agentProfile ?? AGENT_PROFILE_ID;
  return (
    profiles?.profiles.find((profile) => profile.id === id)?.name ??
    'agents’ own profile'
  );
}

/**
 * The choices: Settings › Browser's (named after what it picks now), then
 * agents' own profile, then the user's profiles in their order.
 */
export function browserChoices(
  profiles: BrowserProfiles | undefined,
): PickerChoice[] {
  return [
    { value: '', text: `As in Settings › Browser (${settingName(profiles)})` },
    { value: AGENT_PROFILE_ID, text: 'Agents’ own profile' },
    ...(profiles?.profiles ?? []).map(({ id, name }) => ({
      value: id,
      text: name,
    })),
  ];
}

/**
 * What the picker shows for `identity`: its profile, or Settings ›
 * Browser's when it names none or one deleted since, which is what its
 * agents then get.
 */
export function browserPick(
  identity: Pick<Identity, 'browserProfile'>,
  profiles: BrowserProfiles | undefined,
): string {
  const id = identity.browserProfile;
  if (id === null) return '';
  if (id === AGENT_PROFILE_ID) return id;
  // Until the profiles come, keep the pick rather than show it as gone.
  if (!profiles) return id;
  return profiles.profiles.some((profile) => profile.id === id) ? id : '';
}

/** What the browser field needs from its section. */
export interface BrowserFieldContext {
  api: Pick<AriadneBridge, 'call'>;
  send: (call: () => Promise<IdentitySetup>) => Promise<unknown>;
  /** The browser profiles as main last said, once they came. */
  profiles: () => BrowserProfiles | undefined;
}

/** The "Agents browse in" field of `identity`'s row. */
export function browserField(
  identity: Identity,
  { api, send, profiles }: BrowserFieldContext,
): HTMLElement {
  const picker = createPicker({
    className: 'field',
    choices: browserChoices(profiles()),
  });
  picker.id = `identity-${identity.id}-browser`;
  picker.dataset.focusKey = `${identity.id}:browser`;
  picker.value = browserPick(identity, profiles());
  picker.addEventListener('change', () => {
    void send(() =>
      api.call('identities.update', {
        id: identity.id,
        browserProfile: picker.value || null,
      }),
    ).then(() => {
      // What the host last said, so a refused pick shows the stored one.
      const stored = identitySetup()?.identities.find(
        (one) => one.id === identity.id,
      );
      if (stored) picker.value = browserPick(stored, profiles());
    });
  });
  return el(
    'div',
    { className: 'ai-field' },
    el('label', { htmlFor: picker.id, textContent: 'Agents browse in' }),
    picker,
  );
}
