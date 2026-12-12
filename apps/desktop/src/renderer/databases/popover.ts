import { placeMenu } from '../picker/place.ts';

export interface OpenPopover {
  /** Closes it; `focusAnchor` puts the keyboard back on what opened it. */
  close(focusAnchor?: boolean): void;
  readonly element: HTMLElement;
  /** Whether it closed, however: a late answer then leaves it be. */
  readonly closed: boolean;
}

/**
 * Shows `panel` (a `.menu`) in the top layer under `anchor`, as the picker
 * and the date picker do, and closes it on Escape, a press outside, focus
 * leaving it, a scroll that moves the anchor or the window resizing. A
 * press or focus inside a nested popover (a date picker's) counts as
 * inside, since it sits inside `panel`. `closed` runs once, however it
 * closes.
 */
export function openPopover(
  anchor: HTMLElement,
  panel: HTMLElement,
  closed: () => void,
): OpenPopover {
  panel.popover = 'manual';
  panel.classList.add('menu', 'property-popover');
  anchor.after(panel);
  let open = true;
  panel.showPopover();
  // Which side of the anchor it opened on: it stays there when it grows.
  const below = place() >= anchor.getBoundingClientRect().bottom;
  // Fields that come and go (a rollup's, a formula's suggestions) change its
  // size: place it again so it stays in the window, keeping its side and
  // where it was scrolled to, so what the user types never jumps away.
  const resizes = new ResizeObserver(() => {
    if (open) place(below);
  });
  resizes.observe(panel);

  function close(focusAnchor = false): void {
    if (!open) return;
    open = false;
    const hadFocus = panel.contains(document.activeElement);
    resizes.disconnect();
    panel.remove();
    document.removeEventListener('pointerdown', pressOutside, true);
    document.removeEventListener('scroll', scrolled, true);
    window.removeEventListener('resize', resized);
    // Never leave the keyboard on the page body (AGENTS.md, focus).
    if ((focusAnchor || hadFocus) && anchor.isConnected) anchor.focus();
    closed();
  }

  /** Places it, under the anchor when `stayBelow`; answers its top. */
  function place(stayBelow = false): number {
    const scrolledTo = panel.scrollTop;
    // Its full height, not the one the last placing capped it to.
    panel.style.maxHeight = '';
    const box = anchor.getBoundingClientRect();
    const viewport = { width: innerWidth, height: innerHeight };
    const size = { width: panel.offsetWidth, height: panel.scrollHeight };
    // Asked for no more room than there is below, it always goes there.
    const { left, top, maxHeight } = placeMenu(
      box,
      stayBelow ? { ...size, height: 0 } : size,
      viewport,
    );
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.maxHeight = `${maxHeight}px`;
    panel.scrollTop = scrolledTo;
    return top;
  }

  const pressOutside = (event: Event) => {
    const target = event.target;
    if (
      target instanceof Node &&
      (panel.contains(target) || anchor.contains(target))
    ) {
      return;
    }
    close();
  };
  const scrolled = (event: Event) => {
    const target = event.target;
    if (
      target === document ||
      (target instanceof Node && target.contains(anchor))
    ) {
      close();
    }
  };
  const resized = () => close();
  document.addEventListener('pointerdown', pressOutside, true);
  document.addEventListener('scroll', scrolled, true);
  window.addEventListener('resize', resized);

  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  panel.addEventListener('focusout', (event) => {
    // No next element: the window lost focus, or a part redrew its control.
    const next = event.relatedTarget;
    if (!(next instanceof Node) || panel.contains(next)) return;
    close();
  });
  return {
    close,
    element: panel,
    get closed() {
      return !open;
    },
  };
}
