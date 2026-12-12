import { describe, expect, it } from 'vitest';
import { grantsWindowPermission } from './window-permissions.ts';

const page = { requestingUrl: 'file:///app/index.html', isMainFrame: true };

describe('grantsWindowPermission', () => {
  it("lets only the app's own window, in its main frame, list fonts", () => {
    expect(grantsWindowPermission('local-fonts', page, true)).toBe(true);
    expect(
      grantsWindowPermission(
        'local-fonts',
        { ...page, isMainFrame: false },
        true,
      ),
    ).toBe(false);
    expect(grantsWindowPermission('local-fonts', page, false)).toBe(false);
  });

  it('refuses every other permission to the app window', () => {
    for (const permission of [
      'geolocation',
      'media',
      'notifications',
      'clipboard-read',
    ])
      expect(grantsWindowPermission(permission, page, true)).toBe(false);
  });

  it('lets only video players go fullscreen', () => {
    expect(grantsWindowPermission('fullscreen', page, true)).toBe(false);
    expect(
      grantsWindowPermission(
        'fullscreen',
        {
          requestingUrl: 'https://www.youtube-nocookie.com/embed/x',
          isMainFrame: false,
        },
        false,
      ),
    ).toBe(true);
  });
});
