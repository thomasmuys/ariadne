import { expect, it } from 'vitest';

it('deliberately fails to verify the hosted CI aggregate', () => {
  expect(true).toBe(false);
});
