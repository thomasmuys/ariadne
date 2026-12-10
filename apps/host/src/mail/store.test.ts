import { describe, expect, it } from 'vitest';
import { mergeSeen } from './store.ts';

describe('mergeSeen', () => {
  it('takes only what changed on the server', () => {
    const cases: [boolean, boolean | null, boolean, boolean, boolean][] = [
      // seen here, server at last check, server now, touched → seen after
      [true, false, false, false, true],
      [false, true, true, false, false],
      [false, false, true, false, true],
      [true, true, false, false, false],
      [true, true, false, true, true],
      [false, null, true, false, true],
      [true, null, false, false, true],
      [false, null, false, false, false],
    ];
    for (const [seen, serverSeen, server, touched, after] of cases) {
      const merged = mergeSeen({ seen, serverSeen }, server, touched);
      expect(merged).toEqual({ seen: after, serverSeen: server });
    }
  });
});
