import type { IdentitySetup, Project } from '@ariadne/contracts';
import { createPicker } from '../picker/picker.ts';
import { identitySetup, onIdentities } from './identity-setup.ts';
import { settingRow } from '../project-settings/setting-row.ts';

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
 * A project's identity field in Settings › Projects. A pick commits at once,
 * so it saves on change; a failed save shows the stored one again.
 */
export function projectIdentityField(
  project: Project,
  save: (identityId: string | null) => Promise<unknown>,
): HTMLElement {
  const picker = createPicker({ className: 'field project-identity' });
  picker.id = 'project-settings-identity';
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
  return settingRow(
    picker,
    'Identity',
    'Runs and the assistant here sign in with its connections. Set identities up in Settings › Identities.',
  );
}
