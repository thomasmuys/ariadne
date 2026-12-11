import { describe, expect, it } from 'vitest';
import { agentAccessProblem, health } from './health.ts';

describe('host health', () => {
  it('reports ok with the protocol version', () => {
    const reply = health(new Date('2026-12-08T20:00:00Z'));
    expect(reply).toMatchObject({ status: 'ok', protocolVersion: 1 });
    expect(reply).not.toHaveProperty('agentAccess');
  });

  it('says how much memory the host uses', () => {
    const { memoryMb } = health(new Date('2026-12-08T20:00:00Z'));
    // A Node process holds some megabytes and, in a test, far below 100 GB.
    expect(memoryMb).toBeGreaterThan(1);
    expect(memoryMb).toBeLessThan(100_000);
  });

  it('says whether agents can reach the workspace', () => {
    const reply = health(new Date('2026-12-08T20:00:00Z'), '1.2.3', {
      status: 'off',
      reason: 'port 47701 is in use',
    });
    expect(reply.agentAccess).toEqual({
      status: 'off',
      reason: 'port 47701 is in use',
    });
  });
});

describe('agentAccessProblem', () => {
  const failure = (code: string) =>
    Object.assign(new Error(`listen ${code} 127.0.0.1`), { code });

  it('names a port another program holds', () => {
    expect(agentAccessProblem(failure('EADDRINUSE'), 47701)).toBe(
      'port 47701 is in use',
    );
    expect(agentAccessProblem(failure('EACCES'), 80)).toBe(
      'port 80 is not allowed',
    );
  });

  it('keeps other reasons short', () => {
    expect(agentAccessProblem(new Error('x'.repeat(500)), 1)).toHaveLength(200);
    expect(agentAccessProblem(new Error('  '), 1)).toBe('it could not start');
    expect(agentAccessProblem('weird', 1)).toBe('it could not start');
  });
});
