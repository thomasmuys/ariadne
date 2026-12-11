import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, shell: {} }));

const { regValue, windowsDefaultBrowser, URL_PROG_ID } =
  await import('./default-browser.ts');

/** `reg query` output as reg.exe prints it. */
const query = (key: string, name: string, value: string) =>
  `\r\n${key}\r\n    ${name}    REG_SZ    ${value}\r\n\r\n`;

const CHOICE =
  'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https';

/** A stand-in reg.exe that knows `values`, keyed by key path. */
function reg(values: Record<string, string>) {
  return (args: string[]) => {
    const [, key = '', , name = ''] = args;
    const value = values[key];
    return Promise.resolve(
      value === undefined ? undefined : query(key, name, value),
    );
  };
}

describe('reading reg.exe', () => {
  it('finds a value by name, whatever its case', () => {
    const output = query('HKCU\\X', 'ProgId', 'AriadneURL');
    expect(regValue(output, 'progid')).toBe('AriadneURL');
    expect(regValue(output, 'Hash')).toBeUndefined();
    expect(regValue('ERROR: nothing', 'ProgId')).toBeUndefined();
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
