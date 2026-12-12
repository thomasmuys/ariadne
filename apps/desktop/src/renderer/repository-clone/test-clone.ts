import type { RepositoryClone } from '@ariadne/contracts';

/** A clone as the host tells it, for tests: working, with `fields` over it. */
export function testClone(
  fields: Partial<RepositoryClone> = {},
): RepositoryClone {
  return {
    id: '00000000-0000-4000-8000-00000000c0c0',
    projectId: '00000000-0000-4000-a000-000000000001',
    url: 'https://github.com/acme/game',
    name: 'game',
    folder: '/home/me/Code/game',
    identityName: 'Work',
    identityId: '00000000-0000-4000-8000-0000000000a2',
    state: 'cloning',
    phase: 'receiving',
    percent: 37,
    detail: '1.2 MiB, 2.0 MiB/s',
    defaultBranch: null,
    problem: null,
    warning: null,
    startedAt: '2026-12-12T10:00:00.000Z',
    endedAt: null,
    ...fields,
  };
}
