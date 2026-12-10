/** How near the bottom counts as following the run as it streams. */
const FOLLOW_SLACK_PX = 48;

export interface FollowEnd {
  /** Scrolls to the end, if the user is following it. */
  scrollToEnd(): void;
  /** Follows the end again, as when the view opens. */
  follow(): void;
}

/**
 * Keeps `scroller` at its end while the user follows it there, and leaves
 * it where it is once they scroll up to read.
 */
export function followEnd(scroller: HTMLElement): FollowEnd {
  let stick = true;
  /** Where `scrollToEnd` last put the scroller, until the user scrolls. */
  let pinned: number | undefined;

  function toEnd(): void {
    scroller.scrollTop = scroller.scrollHeight;
    pinned = scroller.scrollTop;
  }

  // The user's own scrolling is never ours, even downwards.
  for (const input of ['wheel', 'pointerdown', 'keydown', 'touchstart']) {
    scroller.addEventListener(input, () => (pinned = undefined), {
      passive: true,
    });
  }
  scroller.addEventListener('scroll', () => {
    const gap =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    // Our own scroll: rows drawn on the way (a long timeline draws the
    // rows in view only) may have made the end move further down.
    if (stick && pinned !== undefined && scroller.scrollTop >= pinned - 1) {
      if (gap >= 1) toEnd();
      return;
    }
    pinned = undefined;
    stick = gap < FOLLOW_SLACK_PX;
  });
  return {
    scrollToEnd() {
      if (stick) toEnd();
    },
    follow() {
      stick = true;
      pinned = undefined;
    },
  };
}
