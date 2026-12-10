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
  scroller.addEventListener('scroll', () => {
    stick =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <
      FOLLOW_SLACK_PX;
  });
  return {
    scrollToEnd() {
      if (stick) scroller.scrollTop = scroller.scrollHeight;
    },
    follow() {
      stick = true;
    },
  };
}
