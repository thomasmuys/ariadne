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
  place();
  // Fields that come and go (a rollup's, a formula's suggestions) change its
  // size: place it again so it stays in the window.
  const resizes = new ResizeObserver(() => {
    if (open) place();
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

  function place(): void {
    // Its full height, not the one the last placing capped it to.
    panel.style.maxHeight = '';
    const { left, top, maxHeight } = placeMenu(
      anchor.getBoundingClientRect(),
      { width: panel.offsetWidth, height: panel.scrollHeight },
      { width: innerWidth, height: innerHeight },
    );
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.maxHeight = `${maxHeight}px`;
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
