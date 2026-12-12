import type { IdentitySetup, Project } from '@ariadne/contracts';
import { createPicker, type Picker } from '../picker/picker.ts';
import { identitySetup, onIdentities } from './identity-setup.ts';

/**
 * The choices of a project's identity: the default one first, named after
 * the identity it stands for, then every identity by name.
 */
export function identityChoices(
  setup: IdentitySetup | undefined,
): { value: string; text: string }[] {
  const fallback = setup?.identities.find((one) => one.id === setup.defaultId);
  return [
    { value: '', text: fallback ? `Default (${fallback.name})` : 'Default' },
    ...(setup?.identities ?? []).map((identity) => ({
      value: identity.id,
      text: identity.name,
    })),
  ];
}

/**
 * A project's identity picker, for its settings to label and place. A pick
 * commits at once, so it saves on change; a failed save shows the stored
 * one again.
 */
export function projectIdentityField(
  project: Project,
  save: (identityId: string | null) => Promise<unknown>,
): Picker {
  const picker = createPicker({ className: 'field project-identity' });
  picker.dataset.focusKey = `${project.id}:identity`;
  const fill = (value: string) => {
    picker.setChoices(identityChoices(identitySetup()));
    picker.value = value;
  };
  fill(project.identityId ?? '');
  // The view draws a new field on its next redraw; until then this one
  // follows renamed identities, and lets go once it is gone.
  const stop = onIdentities(() => {
    if (!picker.isConnected) stop();
    else fill(picker.value);
  });
  picker.addEventListener('change', () => {
    void save(picker.value || null).catch(() => fill(project.identityId ?? ''));
  });
  return picker;
}
