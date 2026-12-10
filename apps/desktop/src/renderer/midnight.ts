/**
 * Calls `callback` a few seconds after every local midnight, for views left
 * open overnight whose "today" moves on.
 */
export function everyMidnight(callback: () => void): void {
  const schedule = () => {
    const now = new Date();
    const next = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      0,
      0,
      5,
    );
    setTimeout(() => {
      callback();
      schedule();
    }, next.getTime() - now.getTime());
  };
  schedule();
}
