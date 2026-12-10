import { describe, expect, it } from 'vitest';

import { artifactPolicy, servedPolicy } from './artifact-scheme.ts';

const directive = (policy: string, name: string) =>
  policy.split('; ').find((part) => part.startsWith(`${name} `));

describe('artifact scheme', () => {
  it('keeps an artifact off the network until the user allows it', () => {
    const offline = artifactPolicy(false);
    expect(directive(offline, 'default-src')).toBe("default-src 'none'");
    expect(directive(offline, 'connect-src')).toBe("connect-src 'none'");
    expect(directive(offline, 'img-src')).toBe('img-src data: blob:');
    expect(offline).not.toContain('https:');
    expect(directive(offline, 'sandbox')).toBe('sandbox allow-scripts');
    const online = artifactPolicy(true);
    expect(directive(online, 'connect-src')).toBe('connect-src https: wss:');
    expect(directive(online, 'form-action')).toBe("form-action 'none'");
  });

  it('runs an artifact in the web session only once the user allows the web', () => {
    expect(servedPolicy(false, false)).toBe(artifactPolicy(false));
    // Allowed, but shown in the offline session: offline there.
    expect(servedPolicy(false, true)).toBe(artifactPolicy(false));
    expect(servedPolicy(true, true)).toBe(artifactPolicy(true));
    expect(servedPolicy(true, false)).toBeUndefined();
  });
});
