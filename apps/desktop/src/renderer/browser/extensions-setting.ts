import {
  extensionLabel,
  type BrowserExtension,
  type BrowserExtensionsState,
  type ExtensionAction,
} from '../../browser-tabs/extensions.ts';
import type { BrowserProfiles } from '../../browser-tabs/profiles.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el, keepingFocus } from '../dom.ts';
import { errorText } from '../error-text.ts';
import type { SettingsPart } from '../settings/settings-section.ts';
import { newerState } from './tab-display.ts';

/** What an extension's row says under its name: its version, or why it doesn't run. */
export function extensionDetail(extension: BrowserExtension): string {
  if (extension.problem) return `Didn’t load: ${extension.problem}`;
  const parts = [
    ...(extension.version ? [`Version ${extension.version}`] : []),
    ...(extension.store ? ['Chrome Web Store'] : []),
    ...(extension.on ? [] : ['Off']),
  ];
  return parts.join(' · ');
}

/** The note for a profile agents browse in too, or '' for another. */
export function agentsNote(profiles: BrowserProfiles, profile: string): string {
  return profiles.agentProfile === profile
    ? 'Agents browse in this profile too. Its extensions don’t get buttons in their tabs, but they still run on the pages agents open there.'
    : '';
}

/**
 * Settings > Browser's Extensions: each of the user's profiles with the
 * extensions added to it, a switch to turn each on or off, Remove,
 * **Chrome Web Store**, which opens the store in a tab of the profile
 * (`openView` shows the browser), and **Add extension…**, which asks for
 * an unpacked extension's folder.
 * Follows changes from other windows; a list being used is redrawn once
 * the keyboard leaves it.
 */
export function mountExtensionsSetting(
  root: HTMLElement,
  api: Pick<
    AriadneBridge,
    | 'getBrowserExtensions'
    | 'onBrowserExtensions'
    | 'browserExtensionAction'
    | 'getBrowserProfiles'
    | 'onBrowserProfiles'
  >,
  openView: (view: 'browser') => void,
): SettingsPart {
  let state: BrowserExtensionsState | undefined;
  let profiles: BrowserProfiles | undefined;
  const heading = el('h3', {
    className: 'settings-subhead',
    id: 'browser-extensions-title',
    textContent: 'Extensions',
    tabIndex: -1,
  });
  const groups = el('div', { className: 'settings-extensions' });
  const message = el('p', { className: 'settings-browser-error' });
  message.setAttribute('role', 'alert');
  message.hidden = true;
  root.append(
    heading,
    el('p', {
      className: 'settings-intro',
      textContent:
        'Extensions, such as a password manager, run in one profile and show their buttons at the right of the address bar. Install one from the Chrome Web Store with Add to Chrome on its page, and it updates by itself; or add one from its unpacked folder, the one that holds its manifest.json. Agents’ own profile runs none.',
    }),
    groups,
    message,
  );

  const fail = (error: unknown) => {
    message.textContent = errorText(error);
    message.hidden = false;
  };
  const act = (action: ExtensionAction) => {
    message.hidden = true;
    return api.browserExtensionAction(action).catch((error: unknown) => {
      fail(error);
      throw error;
    });
  };

  const lists: Lists = {
    heading,
    act,
    openStore: (profile) => {
      act({ type: 'store', profile }).then(
        () => openView('browser'),
        () => undefined,
      );
    },
    redraw: () => render(true),
  };
  /** One profile's part: its name, its extensions, and Add extension. */
  const group = (id: string, name: string) =>
    profileGroup(lists, {
      id,
      name,
      extensions: state?.byProfile[id] ?? [],
      note: profiles ? agentsNote(profiles, id) : '',
    });

  /** True while a redraw takes out the focused control and puts it back. */
  let drawing = false;
  /**
   * Draws the profiles' lists. A switch or button being used stays: the
   * lists wait until focus leaves them, unless the user's own change just
   * landed (`now`), when the focus goes back to the control they used.
   */
  function render(now = false): void {
    if (!state || !profiles) return;
    if (!now && groups.contains(document.activeElement)) return;
    const { profiles: list } = profiles;
    drawing = true;
    keepingFocus(groups, () =>
      groups.replaceChildren(...list.map(({ id, name }) => group(id, name))),
    );
    drawing = false;
  }
  groups.addEventListener('focusout', (event) => {
    if (drawing) return;
    if (!groups.contains(event.relatedTarget as Node | null)) render();
  });

  api.onBrowserExtensions((next) => {
    state = newerState(state, next);
    render();
  });
  api.onBrowserProfiles((next) => {
    profiles = newerState(profiles, next);
    render();
  });
  return {
    show() {
      api.getBrowserExtensions().then((next) => {
        state = newerState(state, next);
        render();
      }, fail);
      api.getBrowserProfiles().then((next) => {
        profiles = newerState(profiles, next);
        render();
      }, fail);
    },
  };
}

/** What the lists' controls need from the section. */
interface Lists {
  /** Takes the keyboard while a removed row goes. */
  heading: HTMLElement;
  /** Sends a change; rejects (after saying why) when main refuses it. */
  act(action: ExtensionAction): Promise<void>;
  /** Draws the lists again now, keeping the focus where it is. */
  redraw(): void;
  /** Opens the Chrome Web Store in a tab of `profile`, and shows it. */
  openStore(profile: string): void;
}

/** A profile's part of the section: its extensions and Add extension. */
function profileGroup(
  lists: Lists,
  profile: {
    id: string;
    name: string;
    extensions: BrowserExtension[];
    note: string;
  },
): HTMLElement {
  const { id, name, extensions, note } = profile;
  const items = el('ul', { className: 'settings-extension-list' });
  items.setAttribute('aria-label', `Extensions in ${name}`);
  items.append(...extensions.map((extension) => row(lists, id, extension)));
  items.hidden = extensions.length === 0;
  const add = button('Add extension…', () => {
    lists.act({ type: 'add', profile: id }).then(lists.redraw, () => undefined);
  });
  add.setAttribute('aria-label', `Add extension to ${name}`);
  add.dataset.focusKey = `add ${id}`;
  const store = button('Chrome Web Store', () => lists.openStore(id));
  store.setAttribute('aria-label', `Open the Chrome Web Store in ${name}`);
  store.dataset.focusKey = `store ${id}`;
  const words = [
    ...(extensions.length === 0 ? ['None yet.'] : []),
    ...(note ? [note] : []),
  ];
  return el(
    'section',
    { className: 'settings-extension-profile' },
    el('h4', {
      className: 'settings-extension-profile-name',
      textContent: name,
    }),
    items,
    ...words.map((text) =>
      el('p', { className: 'settings-intro', textContent: text }),
    ),
    el('div', { className: 'settings-actions' }, store, add),
  );
}

/** An extension's row: a switch named by it, what it is, and Remove. */
function row(
  lists: Lists,
  profile: string,
  extension: BrowserExtension,
): HTMLLIElement {
  const name = extensionLabel(extension);
  const { folder } = extension;
  const box = el('input', { type: 'checkbox', checked: extension.on });
  box.dataset.focusKey = `turn ${profile} ${folder}`;
  box.addEventListener('change', () => {
    const on = box.checked;
    lists.act({ type: 'turn', profile, folder, on }).then(lists.redraw, () => {
      // Refused: the switch goes back to what main has.
      box.checked = !on;
    });
  });
  const remove = button('Remove', () => {
    // The row goes once main answers: keep the keyboard in the section.
    lists.heading.focus();
    lists.act({ type: 'remove', profile, folder }).catch(() => undefined);
  });
  remove.className = 'quiet small';
  remove.setAttribute('aria-label', `Remove ${name}`);
  const detail = el('span', {
    className: 'settings-extension-detail',
    textContent: extensionDetail(extension),
  });
  if (extension.problem) detail.classList.add('settings-browser-error');
  return el(
    'li',
    { title: folder },
    el(
      'label',
      { className: 'settings-extension' },
      box,
      el(
        'span',
        { className: 'settings-extension-words' },
        el('span', { className: 'settings-extension-name', textContent: name }),
        detail,
      ),
    ),
    remove,
  );
}
