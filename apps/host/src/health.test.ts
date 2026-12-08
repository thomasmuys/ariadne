import { describe, expect, it } from 'vitest';
import { health } from './health.ts';

describe('host health', () => {
  it('reports ok with the protocol version', () => {
    const reply = health(new Date('2026-12-08T20:00:00Z'));
    expect(reply).toMatchObject({ status: 'ok', protocolVersion: 1 });
  });
});
