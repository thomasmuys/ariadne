import { describe, expect, it } from 'vitest';
import { accountPart, planName } from './account-text.ts';

describe('accountPart', () => {
  it('keeps one short line of what the tool said', () => {
    expect(accountPart('  ada@example.com\n')).toBe('ada@example.com');
    expect(accountPart('a\nb\tc')).toBe('a b c');
    expect(accountPart('x'.repeat(500))).toHaveLength(80);
  });

  it('says nothing for an empty part', () => {
    expect(accountPart('  ')).toBeUndefined();
    expect(accountPart(null)).toBeUndefined();
    expect(accountPart(undefined)).toBeUndefined();
  });
});

describe('planName', () => {
  it('names a plan from its id', () => {
    expect(planName('max')).toBe('Max plan');
    expect(planName('pro')).toBe('Pro plan');
    expect(planName('self_serve_business')).toBe('Self serve business plan');
    expect(planName('Team plan')).toBe('Team plan');
  });

  it('says nothing without an id', () => {
    expect(planName(undefined)).toBeUndefined();
    expect(planName('')).toBeUndefined();
  });
});
