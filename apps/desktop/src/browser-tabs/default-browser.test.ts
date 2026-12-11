import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, shell: {} }));

const { regValues, windowsDefaultBrowser, URL_PROG_ID } =
  await import('./default-browser.ts');

/** `reg query` output as reg.exe prints it. */
const query = (key: string, name: string, value: string) =>
  `\r\n${key}\r\n    ${name}    REG_SZ    ${value}\r\n\r\n`;

const CHOICE =
  'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https';

/**
 * A stand-in reg.exe that knows `values` (ProgIds keyed by key path, and
 * RegisteredApplications); `/s` lists every key under the one asked.
 */
function reg(values: Record<string, string>) {
  return (args: string[]) => {
    const [, asked = ''] = args;
    const found = Object.entries(values).filter(
      ([key]) =>
        key === asked || (args.includes('/s') && key.startsWith(`${asked}\\`)),
    );
    if (found.length === 0) return Promise.resolve(undefined);
    return Promise.resolve(
      found
        .map(([key, value]) =>
          query(key.replace(/^HKCU/, 'HKEY_CURRENT_USER'), 'ProgId', value),
        )
        .join(''),
    );
  };
}

describe('reading reg.exe', () => {
  it('finds a value by name under each key, whatever its case', () => {
    const output =
      query('HKEY_CURRENT_USER\\A', 'ProgId', 'AriadneURL') +
      query('HKEY_CURRENT_USER\\B', 'ProgId', 'MSEdgeHTM');
    expect([...regValues(output, 'progid')]).toEqual([
      ['HKEY_CURRENT_USER\\A', 'AriadneURL'],
      ['HKEY_CURRENT_USER\\B', 'MSEdgeHTM'],
    ]);
    expect(regValues(output, 'Hash').size).toBe(0);
    expect(regValues('ERROR: nothing', 'ProgId').size).toBe(0);
  });
});

describe('whether Ariadne is the default browser on Windows', () => {
  const registered = { 'HKCU\\Software\\RegisteredApplications': 'x' };

  it('is unregistered without the installer’s entry', async () => {
    await expect(windowsDefaultBrowser(reg({}))).resolves.toBe('unregistered');
  });

  it('reads the https choice', async () => {
    await expect(
      windowsDefaultBrowser(
        reg({ ...registered, [`${CHOICE}\\UserChoice`]: URL_PROG_ID }),
      ),
    ).resolves.toBe('default');
    await expect(
      windowsDefaultBrowser(
        reg({ ...registered, [`${CHOICE}\\UserChoice`]: 'MSEdgeHTM' }),
      ),
    ).resolves.toBe('other');
    // Never chosen: Windows' own default, Edge.
    await expect(windowsDefaultBrowser(reg(registered))).resolves.toBe('other');
  });

  it('finds a ProgId one level under UserChoiceLatest', async () => {
    await expect(
      windowsDefaultBrowser(
        reg({
          ...registered,
          [`${CHOICE}\\UserChoiceLatest\\ProgId`]: URL_PROG_ID,
          [`${CHOICE}\\UserChoice`]: 'MSEdgeHTM',
        }),
      ),
    ).resolves.toBe('default');
  });

  it('prefers Windows 11’s UserChoiceLatest', async () => {
    await expect(
      windowsDefaultBrowser(
        reg({
          ...registered,
          [`${CHOICE}\\UserChoiceLatest`]: URL_PROG_ID,
          [`${CHOICE}\\UserChoice`]: 'MSEdgeHTM',
        }),
      ),
    ).resolves.toBe('default');
    await expect(
      windowsDefaultBrowser(
        reg({
          ...registered,
          [`${CHOICE}\\UserChoiceLatest`]: 'ChromeHTML',
          [`${CHOICE}\\UserChoice`]: URL_PROG_ID,
        }),
      ),
    ).resolves.toBe('other');
  });
});
