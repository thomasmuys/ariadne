import { describe, expect, it, vi } from 'vitest';
import type { WebPreferences } from 'electron';

vi.mock('electron', () => ({ app: {}, session: {} }));

const { lockArtifactView, viewMayNavigate } =
  await import('./artifact-views.ts');

const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';
const SRC = `ariadne-artifact://artifact/${ID}?r=1`;

describe('artifact views', () => {
  it('locks an artifact view down, whatever the page asked for', () => {
    const preferences: WebPreferences = {
      nodeIntegration: true,
      preload: '/tmp/evil.js',
      webSecurity: false,
    };
    expect(
      lockArtifactView(
        preferences,
        { src: SRC, partition: 'artifacts' },
        '/app/artifact-preload.cjs',
      ),
    ).toBe(true);
    expect(preferences).toEqual({
      partition: 'artifacts',
      preload: '/app/artifact-preload.cjs',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
      spellcheck: false,
    });
  });

  it('refuses views that are not artifacts in an artifact session', () => {
    const lock = (params: Record<string, string>) =>
      lockArtifactView({}, params, '/app/artifact-preload.cjs');
    expect(lock({ src: SRC, partition: 'artifacts-web' })).toBe(true);
    expect(lock({ src: SRC })).toBe(false);
    expect(lock({ src: SRC, partition: 'persist:browser' })).toBe(false);
    expect(lock({ src: 'https://example.com', partition: 'artifacts' })).toBe(
      false,
    );
  });

  it('keeps a view and its frames on artifacts', () => {
    expect(viewMayNavigate(`ariadne-artifact://artifact/${ID}?r=2`)).toBe(true);
    expect(viewMayNavigate('about:blank')).toBe(true);
    expect(viewMayNavigate('https://example.com/?typed=secret')).toBe(false);
    expect(viewMayNavigate('ariadne-file://files/x')).toBe(false);
    expect(viewMayNavigate('about:srcdoc')).toBe(false);
  });
});
