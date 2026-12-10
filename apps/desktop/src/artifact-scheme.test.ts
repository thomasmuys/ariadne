import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ protocol: {} }));

const { artifactPage, artifactPolicy, frameMayNavigate } =
  await import('./artifact-scheme.ts');

const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';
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

  it('runs its guard before the artifact, keeping its doctype first', () => {
    const page = artifactPage('  <!DOCTYPE html><p>Hi</p>');
    expect(page.startsWith('  <!DOCTYPE html><script>')).toBe(true);
    expect(page.indexOf('RTC')).toBeLessThan(page.indexOf('<p>Hi</p>'));
    expect(page.indexOf('ariadneArtifactHeight')).toBeGreaterThan(
      page.indexOf('<p>Hi</p>'),
    );
    // No doctype: the guard goes first.
    expect(artifactPage('<p>Hi</p>').startsWith('<script>')).toBe(true);
  });

  it('keeps a frame that shows an artifact on artifacts', () => {
    const from = `ariadne-artifact://artifact/${ID}?r=1`;
    expect(
      frameMayNavigate(from, `ariadne-artifact://artifact/${ID}?r=2`),
    ).toBe(true);
    expect(frameMayNavigate(from, 'https://example.com/?typed=secret')).toBe(
      false,
    );
    expect(frameMayNavigate(from, 'ariadne-file://files/x')).toBe(false);
    // Other frames, such as video players, are not its business.
    expect(
      frameMayNavigate('https://www.youtube-nocookie.com/embed/x', 'https://x'),
    ).toBe(true);
    expect(frameMayNavigate(undefined, 'https://x')).toBe(true);
  });
});
