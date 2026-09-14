import { expect, it } from 'vitest';
import { sign } from './covered.ts';
it('covers only the positive branch', () => { expect(sign(1)).toBe(1); });
