import {
  FolderHarness,
  IdentityConnections,
  IdentityName,
  MAX_IDENTITIES,
  MAX_IDENTITY_NAME_CHARS,
  type Identity,
  type IdentitySetup,
  type Project,
} from '@ariadne/contracts';
import { deleteButton } from '../armed-button.ts';
import {
  addedConnections,
  nameOf,
  onConnectionNames,
} from '../connection-names.ts';
import { button, el } from '../dom.ts';
import { createPicker } from '../picker/picker.ts';
import type {
  SettingsContext,
  SettingsSection,
} from '../settings/settings-section.ts';
import type { SignInPart } from '../ai-sign-in.ts';
import { newerState } from '../browser/tab-display.ts';
import type { BrowserProfiles } from '../../browser-tabs/profiles.ts';
import { browserField } from './identity-browser.ts';
import { createGitHubSignIn, gitFields } from './identity-git.ts';
import {
  changeIdentities,
  identitySetup,
  onIdentities,
} from './identity-setup.ts';

/**
 * The connections an identity can pick for `harness`: the tool's own,
 * then the ones the user added for it, each by its name.
 */
export function connectionChoices(
  harness: FolderHarness,
): { value: string; text: string }[] {
  return [
    { value: harness, text: nameOf(harness) },
    ...addedConnections()
      .filter((connection) => connection.harness === harness)
      .map((connection) => ({ value: connection.id, text: connection.name })),
  ];
}

/**
 * What the second press of Delete says: which projects move to the default
 * identity, so nothing moves without the user seeing it.
 */
export function deleteWords(
  identity: Identity,
  setup: IdentitySetup,
  projects: readonly Pick<Project, 'name' | 'identityId'>[],
): string {
  const fallback = setup.identities.find((one) => one.id === setup.defaultId);
  const moving = projects
    .filter((project) => project.identityId === identity.id)
    .map((project) => project.name);
  if (moving.length === 0 || !fallback) return 'Confirm delete';
  return `Delete? ${moving.join(', ')} ${moving.length === 1 ? 'moves' : 'move'} to ${fallback.name}`;
}

/** Settings › Identities: who Ariadne works as, per project. */
export const identitiesSection: SettingsSection = {
  id: 'identities',
  label: 'Identities',
  group: 'AI',
  description:
    'Who Ariadne works as in a project: each identity signs in with its own connection of each tool, and its runs commit, push and open pull requests as its Git author and GitHub account, and their agents browse in its browser profile. Projects pick one in their settings; the default covers the rest, Mail included.',
  keywords: [
    'accounts',
    'work',
    'personal',
    'connections',
    'profiles',
    'git',
    'github',
    'email',
    'ssh',
    'browser',
  ],
  settings: [
    {
      label: 'New identity',
      help: 'Its own sign-ins, Git name and email, GitHub account and SSH key.',
      keywords: ['git', 'github', 'ssh', 'email', 'work', 'personal'],
      anchor: 'identity-new-name',
    },
  ],
  mount: (root, context) => mountIdentities(root, context),
};

function mountIdentities(root: HTMLElement, context: SettingsContext) {
  const list = el('div', { className: 'identity-list' });
  const status = el('p', { className: 'settings-intro identity-status' });
  status.setAttribute('role', 'status');
  const nameInput = el('input', {
    type: 'text',
    className: 'field',
    id: 'identity-new-name',
    maxLength: MAX_IDENTITY_NAME_CHARS,
    placeholder: 'Work',
  });
  const add = button('Add identity', () => void addIdentity());
  nameInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void addIdentity();
  });
  /** A redraw held back while the user types a name. */
  let redrawLater = false;

  const fail = (error: unknown) => {
    status.textContent =
      error instanceof Error ? error.message : 'That did not work; try again.';
  };
  const send = (call: () => Promise<IdentitySetup>) =>
    changeIdentities(call).then(() => (status.textContent = ''), fail);

  async function addIdentity(): Promise<void> {
    const parsed = IdentityName.safeParse(nameInput.value);
    if (!parsed.success) {
      status.textContent = 'Give it a name, such as Work.';
      nameInput.focus();
      return;
    }
    await send(() => context.api.call('identities.add', { name: parsed.data }));
    if (!status.textContent) nameInput.value = '';
  }
  /** Each identity's GitHub sign-in, kept across redraws. */
  const signIns = new Map<string, SignInPart>();
  /** The browser profiles, for where each identity's agents browse. */
  let profiles: BrowserProfiles | undefined;
  const rows: RowContext = {
    api: context.api,
    send,
    fail,
    profiles: () => profiles,
    projects: () => context.api.call('projects.list'),
    gitHubSignIn: (id) => {
      let part = signIns.get(id);
      if (!part) signIns.set(id, (part = createGitHubSignIn(context.api, id)));
      return part;
    },
  };
  /** Whether the host is there to add to. */
  let connected = true;

  function render(): void {
    if (root.hidden) return;
    const active = document.activeElement;
    if (holdsRedraw(list, active)) {
      redrawLater = true;
      return;
    }
    redrawLater = false;
    const setup = identitySetup();
    const focus =
      active instanceof HTMLElement && list.contains(active)
        ? active.dataset.focusKey
        : undefined;
    list.replaceChildren(
      ...(setup?.identities ?? []).map((identity) =>
        row(identity, setup!, rows),
      ),
    );
    dropSignIns(signIns, setup);
    add.disabled =
      !connected || (setup?.identities.length ?? 0) >= MAX_IDENTITIES;
    if (focus)
      list
        .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focus)}"]`)
        ?.focus();
    // The row whose button had focus is gone: keep the keyboard here.
    else if (active === document.body && root.contains(add)) add.focus();
  }

  list.addEventListener('focusout', () => {
    if (redrawLater) setTimeout(render);
  });
  // Settings draws each section once, for the window's whole life.
  onIdentities(render);
  onConnectionNames(render);
  const takeProfiles = (next: BrowserProfiles) => {
    profiles = newerState(profiles, next);
    render();
  };
  context.api.onBrowserProfiles(takeProfiles);

  root.append(
    list,
    el(
      'div',
      { className: 'settings-field' },
      el('label', { htmlFor: nameInput.id, textContent: 'New identity' }),
      nameInput,
      add,
    ),
    status,
  );
  return {
    show() {
      render();
      context.api.getBrowserProfiles().then(takeProfiles, fail);
    },
    hide() {
      status.textContent = '';
    },
    setConnected(value: boolean) {
      connected = value;
      render();
    },
  };
}

/** Lets go of the sign-ins of identities that were deleted. */
function dropSignIns(
  signIns: Map<string, SignInPart>,
  setup: IdentitySetup | undefined,
): void {
  if (!setup) return;
  for (const [id, part] of signIns)
    if (!setup.identities.some((identity) => identity.id === id)) {
      part.dispose();
      signIns.delete(id);
    }
}

/**
 * Whether a redraw must wait: someone is typing in a field of the list or
 * has a picker's menu open there. It runs once they leave.
 */
function holdsRedraw(list: HTMLElement, active: Element | null): boolean {
  const busy =
    active instanceof HTMLInputElement ||
    active?.getAttribute('aria-expanded') === 'true';
  return busy && list.contains(active);
}

/** What identity `id` picks for `harness` now, as the host last said. */
function currentPick(id: string, harness: FolderHarness): string {
  const identity = identitySetup()?.identities.find((one) => one.id === id);
  return identity?.connections[harness] ?? harness;
}

/** What `identity` picks now, as the host last said. */
function currentConnections(identity: Identity): Identity['connections'] {
  return (
    identitySetup()?.identities.find((one) => one.id === identity.id)
      ?.connections ?? identity.connections
  );
}

/** What a row needs from its section. */
interface RowContext {
  api: SettingsContext['api'];
  send: (call: () => Promise<IdentitySetup>) => Promise<unknown>;
  fail: (error: unknown) => void;
  /** The projects as they are now, for what Delete says will move. */
  projects: () => Promise<readonly Project[]>;
  /** Identity `id`'s GitHub sign-in part. */
  gitHubSignIn: (id: string) => SignInPart;
  /** The browser profiles as main last said, once they came. */
  profiles: () => BrowserProfiles | undefined;
}

function row(
  identity: Identity,
  setup: IdentitySetup,
  rows: RowContext,
): HTMLElement {
  const { api, send, fail, projects } = rows;
  const isDefault = identity.id === setup.defaultId;
  const name = el('input', {
    type: 'text',
    className: 'field identity-name',
    id: `identity-name-${identity.id}`,
    maxLength: MAX_IDENTITY_NAME_CHARS,
    value: identity.name,
  });
  name.dataset.focusKey = `${identity.id}:name`;
  const saveName = () => {
    const parsed = IdentityName.safeParse(name.value);
    if (!parsed.success || parsed.data === identity.name) {
      name.value = identity.name;
      return;
    }
    void send(() =>
      api.call('identities.update', {
        id: identity.id,
        name: parsed.data,
      }),
    );
  };
  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveName();
    } else if (event.key === 'Escape') name.value = identity.name;
  });
  name.addEventListener('blur', saveName);
  const pickers = FolderHarness.options.map((harness) =>
    connectionField(identity, harness, rows),
  );
  const head = el(
    'div',
    { className: 'identity-head' },
    el('label', {
      htmlFor: name.id,
      className: 'visually-hidden',
      textContent: 'Name',
    }),
    name,
  );
  if (isDefault)
    head.append(el('span', { className: 'badge', textContent: 'Default' }));
  else {
    const makeDefault = button('Make default', () => {
      void send(() => api.call('identities.setDefault', { id: identity.id }));
    });
    makeDefault.className = 'quiet small';
    makeDefault.setAttribute('aria-label', `Make ${identity.name} the default`);
    makeDefault.dataset.focusKey = `${identity.id}:default`;
    const remove = deleteButton(identity.name, () => {
      void send(() => api.call('identities.remove', { id: identity.id }));
    });
    remove.dataset.focusKey = `${identity.id}:delete`;
    // The armed text names the projects that move.
    remove.addEventListener('click', () => {
      if (remove.dataset.armed !== 'true') return;
      void projects().then((list) => {
        // Disarmed meanwhile: the button says Delete again.
        if (remove.dataset.armed !== 'true') return;
        const words = deleteWords(identity, setup, list);
        remove.textContent = words;
        remove.setAttribute('aria-label', `${words}: ${identity.name}`);
      }, fail);
    });
    head.append(makeDefault, remove);
  }
  return el(
    'section',
    { className: 'identity' },
    head,
    el('div', { className: 'identity-connections' }, ...pickers),
    el('p', { className: 'identity-group', textContent: 'Git and GitHub' }),
    gitFields(identity, rows, rows.gitHubSignIn(identity.id)),
    el('p', { className: 'identity-group', textContent: 'Browser' }),
    el(
      'div',
      { className: 'identity-connections identity-browser' },
      browserField(identity, rows),
    ),
  );
}

function connectionField(
  identity: Identity,
  harness: FolderHarness,
  { api, send }: RowContext,
): HTMLElement {
  const picker = createPicker({
    className: 'field',
    choices: connectionChoices(harness),
  });
  picker.id = `identity-${identity.id}-${harness}`;
  picker.dataset.focusKey = `${identity.id}:${harness}`;
  picker.value = identity.connections[harness];
  picker.addEventListener('change', () => {
    // What the host last said, so a quick second pick keeps the first.
    const connections = IdentityConnections.parse({
      ...currentConnections(identity),
      [harness]: picker.value,
    });
    void send(() =>
      api.call('identities.update', { id: identity.id, connections }),
    ).then(() => (picker.value = currentPick(identity.id, harness)));
  });
  return el(
    'div',
    { className: 'ai-field' },
    el('label', { htmlFor: picker.id, textContent: nameOf(harness) }),
    picker,
  );
}
