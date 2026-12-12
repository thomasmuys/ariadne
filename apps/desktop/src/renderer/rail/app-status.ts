import type { HostConnectionState } from '../../host-client.ts';
import { describeHostState } from '../describe-state.ts';
import { button, el } from '../dom.ts';
import { setIcon } from '../icons.ts';
import { createPopoverMenu, type PopoverMenu } from '../popover-menu.ts';
import type { ResourceUse } from '../../resources/channels.ts';
import {
  followResources,
  summaryText,
  type ResourceFollower,
} from '../resources/follow-resources.ts';
import { RESOURCES_HEADING_ID } from '../resources/resources-table.ts';
import type { SettingsNeed } from '../settings/settings-view.ts';

/** How long the host may take to start before the icon is marked. */
export const START_GRACE_MS = 3000;
/** How long the pointer rests on the icon before its panel opens. */
export const HOVER_OPEN_MS = 250;
/** How long the panel stays after the pointer leaves it and the icon. */
export const HOVER_CLOSE_MS = 300;

export interface AppStatusOptions {
  /** The rail's status icon. */
  button: HTMLButtonElement;
  /** The popover it opens, a sibling element the status fills. */
  panel: HTMLElement;
  /** Opens Settings, on section `id`. */
  openSettings(id: string): void;
  /** What Ariadne uses now, read every few seconds while the panel shows. */
  readResources(): Promise<ResourceUse>;
}

export interface AppStatus {
  showHostState(state: HostConnectionState): void;
  /** Lists what in Settings needs the user (a failed backup, an update). */
  showNeeds(needs: readonly SettingsNeed[]): void;
}

/**
 * The rail's status icon (docs/design.md, Project rail): quiet while all is
 * well, marked while the host is not connected or agent access is off. Its
 * panel, opened by hovering, focusing and pressing it or with Enter, says the
 * host's status and lists what in Settings needs the user.
 */
export function createAppStatus({
  button: toggle,
  panel,
  openSettings,
  readResources,
}: AppStatusOptions): AppStatus {
  setIcon(toggle, 'pulse', 'Status: Starting');
  // The panel is the tooltip: a native one would cover it.
  toggle.removeAttribute('title');
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panel.id);

  const title = el('h2', {
    id: 'app-status-title',
    className: 'app-status-title',
    textContent: 'Status',
  });
  const word = el('p', { className: 'app-status-word' });
  const detail = el('p', { className: 'app-status-detail' });
  const needsList = el('ul', { className: 'app-status-needs' });
  const needsHeading = el('h3', {
    className: 'app-status-heading',
    textContent: 'Needs you',
  });
  const needsPart = el('section', {}, needsHeading, needsList);
  needsPart.hidden = true;
  const details = button('Open Settings › Updates', () => go('about'), {
    className: 'quiet app-status-details',
  });
  const usage = usageLine(readResources, () =>
    go(`diagnostics#${RESOURCES_HEADING_ID}`),
  );
  panel.classList.add('menu', 'app-status-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', title.id);
  panel.append(title, word, detail, usage.element, needsPart, details);

  const popover = createPopoverMenu({
    button: toggle,
    panel,
    onShow: () => {
      place();
      usage.start();
    },
    onHide: () => usage.stop(),
  });

  /** Puts the panel beside the icon, its foot level with the icon's. */
  function place(): void {
    const box = toggle.getBoundingClientRect();
    panel.style.left = `${Math.round(box.right + 8)}px`;
    panel.style.bottom = `${Math.round(window.innerHeight - box.bottom)}px`;
  }

  function go(id: string): void {
    popover.hide(false);
    openSettings(id);
  }

  openOnHover(toggle, panel, popover);

  let shownNeeds: readonly SettingsNeed[] = [];
  let mark: string | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;

  function drawMark(): void {
    if (mark) toggle.dataset.tone = mark;
    else delete toggle.dataset.tone;
  }

  return {
    showHostState(state) {
      const text = describeHostState(state);
      toggle.setAttribute('aria-label', `Status: ${text.word}`);
      toggle.setAttribute('aria-description', text.detail);
      word.textContent = text.word;
      word.dataset.tone = text.tone;
      detail.textContent = text.detail;
      clearTimeout(graceTimer);
      mark = text.tone === 'ok' ? undefined : text.tone;
      // Every start passes through Starting: mark it only if it lasts.
      if (state.status === 'connecting') {
        graceTimer = setTimeout(() => {
          mark = 'pending';
          drawMark();
        }, START_GRACE_MS);
        mark = undefined;
      }
      drawMark();
    },
    showNeeds(needs) {
      if (sameNeeds(needs, shownNeeds)) return;
      shownNeeds = needs;
      const focused = panel.contains(document.activeElement)
        ? (document.activeElement as HTMLElement).dataset.need
        : undefined;
      needsList.replaceChildren(
        ...needs.map((need) => {
          const open = button('', () => go(need.id), {
            className: 'quiet app-status-need',
          });
          open.dataset.need = need.id;
          open.append(
            el('span', {
              className: 'app-status-need-label',
              textContent: need.label,
            }),
            el('span', {
              className: 'app-status-need-reason',
              textContent: need.reason,
            }),
          );
          return el('li', {}, open);
        }),
      );
      needsPart.hidden = needs.length === 0;
      // Keep the keyboard on the same row, or on Updates once it is gone.
      if (focused !== undefined) {
        (
          needsList.querySelector<HTMLElement>(
            `[data-need="${CSS.escape(focused)}"]`,
          ) ?? details
        ).focus();
      }
    },
  };
}

/**
 * Memory and CPU in one quiet line, read every few seconds between `start`
 * and `stop` (while the panel shows); pressing it calls `open`.
 */
function usageLine(
  read: () => Promise<ResourceUse>,
  open: () => void,
): { element: HTMLButtonElement } & ResourceFollower {
  const line = button('Memory …', open, {
    className: 'quiet app-status-usage',
  });
  line.title = 'Memory and CPU of each part, in Settings › Diagnostics';
  const follower = followResources(
    read,
    (use) => {
      line.textContent = summaryText(use);
      line.setAttribute(
        'aria-label',
        `${summaryText(use)}. Open Settings › Diagnostics`,
      );
    },
    // The status above says why when the host is gone; keep the last numbers.
    () => undefined,
  );
  return { element: line, ...follower };
}

/**
 * Opens the panel after the pointer rests on the icon, without taking the
 * keyboard, and closes it a moment after the pointer leaves both the icon
 * and the panel, unless the user opened it on purpose.
 */
function openOnHover(
  toggle: HTMLButtonElement,
  panel: HTMLElement,
  popover: PopoverMenu,
): void {
  // Hover: open after a short rest, close a moment after the pointer leaves
  // both the icon and the panel, unless the user opened it on purpose.
  let byHover = false;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  const later = (run: () => void, ms: number) => {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(run, ms);
  };
  const enter = () => {
    if (popover.open) return clearTimeout(hoverTimer);
    later(() => {
      if (popover.open) return;
      byHover = true;
      popover.show(false);
    }, HOVER_OPEN_MS);
  };
  const leave = () => {
    if (popover.open && !byHover) return clearTimeout(hoverTimer);
    later(() => {
      if (byHover) popover.hide(false);
    }, HOVER_CLOSE_MS);
  };
  for (const target of [toggle, panel]) {
    target.addEventListener('pointerenter', enter);
    target.addEventListener('pointerleave', leave);
  }
  // A keyboard user who tabs onto the icon sees the panel too, as on hover.
  toggle.addEventListener('focus', (event) => {
    // Not when Escape or a choice in the panel hands the keyboard back.
    const from = event.relatedTarget;
    if (from instanceof Node && panel.contains(from)) return;
    if (popover.open || !toggle.matches(':focus-visible')) return;
    byHover = true;
    popover.show(false);
  });
  toggle.addEventListener('blur', (event) => {
    const next = event.relatedTarget;
    if (!byHover || (next instanceof Node && panel.contains(next))) return;
    popover.hide(false);
  });
  // Once the keyboard is inside, it stays open until Escape or a click away.
  panel.addEventListener('focusin', () => {
    clearTimeout(hoverTimer);
    byHover = false;
  });
  // A press or a key on a panel the pointer opened keeps it open until
  // Escape or a click elsewhere, and takes the keyboard into it.
  toggle.addEventListener(
    'click',
    (event) => {
      clearTimeout(hoverTimer);
      const pin = byHover && popover.open;
      byHover = false;
      if (!pin) return;
      event.stopImmediatePropagation();
      panel.querySelector<HTMLElement>('button')?.focus();
    },
    { capture: true },
  );
}

function sameNeeds(
  a: readonly SettingsNeed[],
  b: readonly SettingsNeed[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (need, i) =>
        need.id === b[i]?.id &&
        need.label === b[i].label &&
        need.reason === b[i].reason,
    )
  );
}
