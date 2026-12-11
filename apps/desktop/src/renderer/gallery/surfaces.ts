/**
 * The gallery's surfaces: menus and popovers, dialogs and sheets, empty
 * states, and rows and cards, drawn by the code the views use.
 */
import { button, el } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';
import { iconButton } from '../icons.ts';
import { createMenuButton } from '../menu-button.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { fillNavRow } from '../nav-row.ts';
import { createTipCard } from '../tips/tip-card.ts';
import { createPanelHead, createViewHead } from '../view-head.ts';
import { listSamples } from './list-samples.ts';
import { sampleEvent } from './sample-event.ts';
import { type GallerySection, specimen, specimenRow } from './specimen.ts';
import { taskSamples } from './task-samples.ts';

const nothing = () => undefined;

/** A menu drawn open in the page's flow, with each state of an item. */
function staticMenu(): HTMLElement {
  // Only to look at, so out of the keys and the tree; the live menu button
  // beside it is the one to use. As a shown `.menu` it counts as an open
  // overlay (`overlayOpen`), so no tip shows over the gallery.
  const menu = el('div', { className: 'menu gallery-static' });
  menu.inert = true;
  menu.setAttribute('aria-hidden', 'true');
  // Items are divs, as `createMenu` draws them.
  const item = (text: string) =>
    el('div', { className: 'menu-item', textContent: text });
  menu.append(
    item('Open'),
    item('Rename'),
    el('div', { className: 'menu-separator' }),
    item('Duplicate'),
    item('Move to trash'),
  );
  return menu;
}

/** A real menu button: opens, moves with the arrows, closes with Escape. */
function liveMenu(): HTMLElement {
  const opener = button('Sort by', nothing, { className: 'with-icon' });
  const menu = el('div', { className: 'menu' });
  menu.setAttribute('aria-label', 'Sort by');
  let chosen = 'Manual';
  createMenuButton({
    button: opener,
    menu,
    choices: () =>
      ['Manual', 'Due date', 'Priority', 'Title'].map((label, at) => ({
        label,
        checked: label === chosen,
        ...(at === 1 ? { separator: true } : {}),
      })),
    choose: (choice) => (chosen = choice.label),
  });
  return el('div', { className: 'gallery-anchor' }, opener, menu);
}

function menuRows(): HTMLElement[] {
  return [
    specimenRow(
      'Menu',
      specimen('Drawn open, with a separator', staticMenu()),
      specimen('Menu button (press it, then ↑ ↓)', liveMenu()),
    ),
  ];
}

/** A dialog box drawn in the page's flow, for the screenshots. */
function staticDialog(): HTMLElement {
  const title = el('h2', {
    className: 'dialog-title',
    textContent: 'Delete “Game design notes”?',
  });
  return el(
    'div',
    { className: 'dialog gallery-static' },
    title,
    el('p', {
      textContent: 'It moves to the trash, where you can restore it.',
    }),
    el(
      'div',
      { className: 'dialog-actions' },
      button('Cancel', nothing),
      button('Delete', nothing, { className: 'danger' }),
    ),
  );
}

/**
 * A button that opens a real modal dialog, which Escape, Close or a click
 * beside it shuts.
 */
function liveDialog(onHide: (close: () => void) => void): HTMLElement {
  const title = el('h2', {
    id: 'gallery-dialog-title',
    className: 'dialog-title',
    textContent: 'A modal dialog',
  });
  const close = button('Close', () => hide(), { className: 'primary' });
  const backdrop = modalDialog(
    title.id,
    title,
    el('p', { textContent: 'Focus stays inside until it closes.' }),
    el('div', { className: 'dialog-actions' }, close),
  );
  const opener = button('Open dialog', () => {
    backdrop.hidden = false;
    setOthersInert(backdrop, true);
    close.focus();
  });
  function hide(returnFocus = true): void {
    if (backdrop.hidden) return;
    setOthersInert(backdrop, false);
    backdrop.hidden = true;
    if (returnFocus) opener.focus();
  }
  backdrop.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) hide();
  });
  onHide(() => hide(false));
  return el('div', {}, opener, backdrop);
}

/** A side panel's sheet with its header, as the assistant draws it. */
function sideSheet(): HTMLElement {
  const sheet = el('section', {
    id: 'gallery-panel',
    className: 'side-panel gallery-sheet',
  });
  const head = createPanelHead(sheet, 'Comments', 'Close comments', nothing);
  sheet.append(
    head.element,
    el('p', {
      className: 'gallery-sheet-body',
      textContent: 'A panel holds its own scroll inside its corners.',
    }),
  );
  return sheet;
}

/** A view's header row, with its title and quiet actions. */
function viewHead(): HTMLElement {
  const head = createViewHead(
    button('Filter', nothing, { className: 'quiet small' }),
    button('Display', nothing, { className: 'quiet small' }),
  );
  head.title.textContent = 'Tasks';
  head.title.removeAttribute('tabindex');
  return el('div', { className: 'gallery-view-head' }, head.element);
}

function sheetRows(onHide: (close: () => void) => void): HTMLElement[] {
  return [
    specimenRow(
      'Dialogs',
      specimen('Dialog', staticDialog()),
      specimen('Modal (press it)', liveDialog(onHide)),
      specimen('Event details (press it)', sampleEvent(onHide)),
    ),
    specimenRow(
      'Sheets and headers',
      specimen('Side panel', sideSheet()),
      specimen('View header', viewHead()),
    ),
  ];
}

function emptyRows(): HTMLElement[] {
  const full = createEmptyState({
    text: 'No tasks yet. Add the first one above.',
    action: { label: 'New task', run: nothing },
  });
  const compact = createEmptyState({
    text: 'No favourites yet.',
    compact: true,
  });
  return [
    specimenRow(
      'Empty states',
      specimen('In a view', full.element),
      specimen('Compact, in the sidebar', compact.element),
    ),
  ];
}

/** A sidebar row in one state. */
function navRow(
  label: string,
  state: { pressed?: boolean; badge?: string; shortcut?: string } = {},
): HTMLButtonElement {
  const row = button('', nothing, { className: 'nav-row' });
  fillNavRow(row, 'tasks', label, state.shortcut);
  row.setAttribute('aria-pressed', String(state.pressed ?? false));
  if (state.badge) {
    row.append(
      el('span', { className: 'nav-badge', textContent: state.badge }),
    );
  }
  return row;
}

function tipCard(): HTMLElement {
  const card = createTipCard();
  card.show({ text: 'Press Ctrl K to run any command.', learnMore: nothing });
  return card.element;
}

function rowRows(): HTMLElement[] {
  const [taskRows, cards] = taskSamples();
  const rows = el(
    'nav',
    { className: 'gallery-nav' },
    navRow('Tasks'),
    navRow('Current place', { pressed: true }),
    navRow('With a key', { shortcut: 'Ctrl J' }),
    navRow('Waiting', { badge: '3' }),
  );
  rows.setAttribute('aria-label', 'Sample rows');
  return [
    specimenRow(
      'Sidebar and tips',
      specimen('Sidebar rows: plain, current, key, count', rows),
      specimen('Tip', tipCard()),
      specimen('Icon button in a row', iconButton('more', 'More actions')),
    ),
    specimenRow('Task rows', ...taskRows),
    specimenRow('Mail and run rows', ...listSamples()),
    specimenRow('Board cards', ...cards),
  ];
}

export const SURFACE_SECTIONS: readonly GallerySection[] = [
  { id: 'gallery-menus', title: 'Menus and popovers', draw: menuRows },
  { id: 'gallery-sheets', title: 'Dialogs and sheets', draw: sheetRows },
  { id: 'gallery-empty', title: 'Empty states', draw: emptyRows },
  { id: 'gallery-rows', title: 'Rows and cards', draw: rowRows },
];
