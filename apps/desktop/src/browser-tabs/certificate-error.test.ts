import { describe, expect, it } from 'vitest';
import { certificateError } from './certificate-error.ts';

describe('certificateError', () => {
  it('names what is wrong with the certificate, and the site', () => {
    const at = 'https://self-signed.example:8443/login';
    expect(certificateError(-202, at)).toEqual({
      host: 'self-signed.example:8443',
      problem: 'unknown-issuer',
    });
    expect(certificateError(-200, at)?.problem).toBe('other-site');
    expect(certificateError(-201, at)?.problem).toBe('expired');
    expect(certificateError(-206, at)?.problem).toBe('revoked');
    // Every other certificate error, and a pinned key that doesn't match.
    expect(certificateError(-208, at)?.problem).toBe('untrusted');
    // Too long a validity is not the computer's clock.
    expect(certificateError(-213, at)?.problem).toBe('untrusted');
    expect(certificateError(-299, at)?.problem).toBe('untrusted');
    expect(certificateError(-150, at)?.problem).toBe('untrusted');
  });

  it('leaves out loads that failed for other reasons', () => {
    const at = 'https://example.com/';
    expect(certificateError(-105, at)).toBeUndefined(); // name not resolved
    expect(certificateError(-107, at)).toBeUndefined(); // SSL protocol error
    expect(certificateError(-300, at)).toBeUndefined(); // invalid URL
    expect(certificateError(-199, at)).toBeUndefined();
  });

  it('keeps an address it cannot read as it was, cut short', () => {
    expect(certificateError(-202, 'not a url')?.host).toBe('not a url');
    expect(certificateError(-202, 'x'.repeat(1000))?.host).toHaveLength(253);
  });
});
