/** What is wrong with a site's certificate, in words a person can act on. */
export type CertificateProblem =
  'other-site' | 'expired' | 'unknown-issuer' | 'revoked' | 'untrusted';

/** A page that didn't load because its site's certificate can't be trusted. */
export interface CertificateError {
  /** The site the tab tried to reach, as its address names it. */
  host: string;
  problem: CertificateProblem;
}

/** Chromium's certificate errors are numbered -200 to -299. */
const FIRST_CERT_ERROR = -200;
const LAST_CERT_ERROR = -299;
/** A site whose pinned keys don't match: no less a certificate error. */
const ERR_SSL_PINNED_KEY_NOT_IN_CERT_CHAIN = -150;

/** The Chromium codes that have words of their own; the rest are 'untrusted'. */
const PROBLEMS: Partial<Record<number, CertificateProblem>> = {
  [-200]: 'other-site', // ERR_CERT_COMMON_NAME_INVALID
  [-201]: 'expired', // ERR_CERT_DATE_INVALID
  [-202]: 'unknown-issuer', // ERR_CERT_AUTHORITY_INVALID
  [-206]: 'revoked', // ERR_CERT_REVOKED
  [-210]: 'other-site', // ERR_CERT_NON_UNIQUE_NAME
  [-213]: 'expired', // ERR_CERT_VALIDITY_TOO_LONG
};

/**
 * The certificate error a failed load (Chromium's `code`, the address it
 * tried) stands for, or undefined when it failed for another reason.
 * Electron refuses every bad certificate unless asked otherwise, and
 * Ariadne never asks: there is no way past it, for HSTS sites or any other.
 */
export function certificateError(
  code: number,
  url: string,
): CertificateError | undefined {
  const isCertificate =
    (code <= FIRST_CERT_ERROR && code >= LAST_CERT_ERROR) ||
    code === ERR_SSL_PINNED_KEY_NOT_IN_CERT_CHAIN;
  if (!isCertificate) return undefined;
  let host = url;
  try {
    host = new URL(url).host || url;
  } catch {
    // Not an address: name it as it was given.
  }
  return { host: host.slice(0, 253), problem: PROBLEMS[code] ?? 'untrusted' };
}
