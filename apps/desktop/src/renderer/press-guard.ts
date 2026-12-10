export interface PressGuard {
  /**
   * Call first thing in a redraw: true while a pointer button is down in the
   * area, and the redraw then runs again once it is released.
   */
  held(): boolean;
}

/** Holds redraws of `area` while a button is down in it, so the click lands. */
export function holdWhilePressed(
  area: HTMLElement,
  redraw: () => void,
): PressGuard {
  let pressing = false;
  let later = false;
  area.addEventListener('pointerdown', () => (pressing = true));
  const release = () => {
    if (!pressing) return;
    pressing = false;
    setTimeout(() => {
      if (later) redraw();
    });
  };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  return {
    held() {
      later = pressing;
      return pressing;
    },
  };
}
