import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import {
  DEFAULT_PROFILE,
  MAX_PROFILE_NAME,
  type BrowserProfile,
  type BrowserProfiles,
  type ProfileAction,
} from '../../browser-tabs/profiles.ts';
import type { AriadneBridge } from '../../ipc.ts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPopoverMenu } from '../popover-menu.ts';
import { newerState, profileBadge } from './tab-display.ts';
import { icon } from '../icons.ts';

export interface ProfileMenuOptions {
  /** The button that opens the menu, named after the profile new tabs use. */
  toggle: HTMLButtonElement;
  /** The popover. */
  panel: HTMLElement;
  api: Pick<
    AriadneBridge,
    'getBrowserProfiles' | 'onBrowserProfiles' | 'browserProfileAction'
  >;
  /** Opens a new tab in a profile. */
  openTab(profile: string): void;
  /** Called when the profiles change, so the view redraws. */
  onChange(): void;
  onError(error: unknown): void;
}

export interface ProfileMenu {
  /** Loads the profiles; pushed changes arrive on their own. */
  load(): void;
  /** Shows the profiles, and `current`, the one new tabs open in. */
  render(current: string): void;
  /** The profile name a tab shows, if any (`profileBadge`). */
  badge(
    tab: Pick<BrowserTab, 'profile'> & { byAgent?: boolean },
  ): string | undefined;
}

interface Row {
  item: HTMLLIElement;
  open: HTMLButtonElement;
  rename: HTMLButtonElement;
  /** Shown in the name's place while it is being renamed. */
  field: HTMLInputElement;
  remove: HTMLButtonElement | undefined;
  name: string;
}

/** Sends a change; false, with the reason shown, when it was refused. */
type Send = (action: ProfileAction) => Promise<boolean>;

function startRename(row: Row, value = row.name): void {
  row.field.value = value;
  row.open.hidden = true;
  row.field.hidden = false;
  row.field.focus();
  row.field.select();
}

function endRename(row: Row, id: string, send: Send | undefined): void {
  if (row.field.hidden) return;
  // Read before hiding: hiding drops the field's own blur save.
  const name = row.field.value;
  row.field.hidden = true;
  row.open.hidden = false;
  if (send && name.trim() && name !== row.name) {
    // Refused (name taken): give the typed name back beside the reason.
    void send({ type: 'rename', id, name }).then((done) => {
      if (!done && row.item.isConnected) startRename(row, name);
    });
  }
}

/** A profile's row: open a tab in it, rename it and, but the default, delete it. */
function makeRow(
  { id, name }: BrowserProfile,
  { send, open: onOpen }: { send: Send; open(): void },
): Row {
  const open = button('', onOpen, {
    className: 'menu-item browser-profile-open',
  });
  const field = el('input', {
    className: 'browser-profile-name',
    hidden: true,
  });
  field.maxLength = MAX_PROFILE_NAME;
  const rename = button('Rename', () => startRename(row), {
    className: 'quiet small',
  });
  const item = el('li', {}, open, field, rename);
  const row: Row = { item, open, rename, field, remove: undefined, name };
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    // Leaves the menu open: Escape ends the rename only.
    event.preventDefault();
    event.stopPropagation();
    endRename(row, id, event.key === 'Enter' ? send : undefined);
    open.focus();
  });
  field.addEventListener('blur', () => endRename(row, id, send));
  if (id !== DEFAULT_PROFILE.id) {
    row.remove = button('Delete', () => undefined, {
      className: 'quiet small danger',
    });
    armOnce(row.remove, {
      armedText: 'Delete sign-ins?',
      armedLabel:
        'Delete sign-ins? Press again to delete this profile with its tabs and sign-ins',
      onConfirm: () => void send({ type: 'delete', id }),
    });
    item.append(row.remove);
  }
  return row;
}

/** Brings a row up to date with its profile, in place. */
function showRow(row: Row, profile: BrowserProfile, current: string): void {
  row.name = profile.name;
  if (row.open.textContent !== profile.name) {
    row.open.textContent = profile.name;
  }
  row.open.setAttribute('aria-current', String(profile.id === current));
  row.open.title = `Open a new tab in ${profile.name}`;
  row.rename.setAttribute('aria-label', `Rename, ${profile.name}`);
  row.field.setAttribute('aria-label', `Name of ${profile.name}`);
  if (row.remove && row.remove.dataset.armed !== 'true') {
    row.remove.setAttribute('aria-label', `Delete, ${profile.name}`);
  }
}

/** The menu's fixed parts: a heading, the rows' list, the add form and errors. */
function menuDom(panel: HTMLElement) {
  const list = el('ul', { className: 'browser-profile-list' });
  const newName = el('input', {
    placeholder: 'New profile name',
    autocomplete: 'off',
    spellcheck: false,
  });
  newName.setAttribute('aria-label', 'New profile name');
  newName.maxLength = MAX_PROFILE_NAME;
  const add = el('button', {
    type: 'submit',
    className: 'small',
    textContent: 'Add',
  });
  const form = el('form', { className: 'browser-profile-add' }, newName, add);
  const message = el('p', { className: 'browser-profile-error', hidden: true });
  message.setAttribute('role', 'alert');
  panel.append(
    el('p', { className: 'browser-profile-label', textContent: 'Profiles' }),
    el('p', {
      className: 'browser-profile-hint',
      textContent:
        'Each keeps its own sign-ins. Pick one to open a new tab in it.',
    }),
    list,
    form,
    message,
  );
  return { list, newName, form, message };
}

/**
 * The browser's profile menu: open a new tab in a profile, and add, rename
 * or delete profiles. Rows are kept per profile and changed in place, so a
 * change from another window never replaces a field being typed in.
 */
export function createProfileMenu(options: ProfileMenuOptions): ProfileMenu {
  const { toggle, panel, api } = options;
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panel.id);
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Profiles');
  const popover = createPopoverMenu({ button: toggle, panel });
  const { list, newName, form, message } = menuDom(panel);
  const rows = new Map<string, Row>();
  let profiles: BrowserProfiles | undefined;

  const send: Send = (action) => {
    message.hidden = true;
    return api.browserProfileAction(action).then(
      () => true,
      (error: unknown) => {
        message.textContent = errorText(error);
        message.hidden = false;
        return false;
      },
    );
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = newName.value;
    if (!name.trim()) return;
    void send({ type: 'create', name }).then((done) => {
      if (done && newName.value === name) newName.value = '';
    });
  });

  function take(next: BrowserProfiles): void {
    profiles = newerState(profiles, next);
    options.onChange();
  }
  api.onBrowserProfiles(take);

  function rowOf(profile: BrowserProfile): Row {
    let row = rows.get(profile.id);
    if (!row) {
      row = makeRow(profile, {
        send,
        open: () => {
          popover.hide(true);
          options.openTab(profile.id);
        },
      });
      rows.set(profile.id, row);
    }
    return row;
  }

  function render(current: string): void {
    if (!profiles) return;
    const ids = profiles.profiles.map((profile) => profile.id);
    for (const [id, row] of rows) {
      if (ids.includes(id)) continue;
      row.item.remove();
      rows.delete(id);
    }
    const wanted = profiles.profiles.map((profile) => {
      const row = rowOf(profile);
      showRow(row, profile, current);
      return row.item;
    });
    // Moving a node ends a press on it: only reorder when the order changed.
    const order = [...list.children];
    if (wanted.some((item, at) => order[at] !== item)) list.append(...wanted);
    const name =
      profiles.profiles.find((profile) => profile.id === current)?.name ??
      DEFAULT_PROFILE.name;
    // Written only when it changes, so screen readers don't hear it again.
    if (toggle.textContent === name) return;
    toggle.replaceChildren(name, icon('chevronDown'));
    toggle.title = `Profiles: new tabs open in ${name}`;
    toggle.setAttribute('aria-label', `${name}, profile for new tabs`);
  }

  return {
    load: () => void api.getBrowserProfiles().then(take, options.onError),
    render,
    badge: (tab) => profileBadge(profiles, tab),
  };
}
