/**
 * Sites that ask for a user name and password themselves (HTTP sign-in,
 * Electron's `login` event): which requests may ask, and one tab's queue of
 * them. Pure, so every way a request ends is tested alone.
 */

/** A site's request to sign in, as the tab's sign-in bar shows it. */
export interface SignInPrompt {
  id: string;
  /** Who asks: the site's origin, or the proxy's `host:port`. */
  origin: string;
  /** The name the site gives what it guards; may be empty. Untrusted. */
  realm: string;
  /** A proxy between Ariadne and the web asks, not a site. */
  proxy: boolean;
  /** The site is reached over plain `http:`, so the password travels unencrypted. */
  plain: boolean;
  /** The user name and password tried last for it didn't work. */
  retry: boolean;
  /**
   * A page or frame being opened asks, so the bar may take the keyboard;
   * a request from a page already open never does.
   */
  opening: boolean;
}

/** What the user typed on the sign-in bar. */
export interface Credentials {
  user: string;
  password: string;
}

/** Requests one tab may have waiting; more are refused at once. */
export const MAX_SIGN_INS_WAITING = 10;
/** Longest realm kept; sites choose their own. */
export const MAX_REALM_LENGTH = 200;
/** Longest user name or password a window may send; longer is refused. */
export const MAX_CREDENTIAL_LENGTH = 1024;

/** The parts of Electron's `login` event a request is judged on. */
export interface LoginDetails {
  url: string;
  isRequestForNavigation: boolean;
  firstAuthAttempt: boolean;
}

export interface LoginAuth {
  isProxy: boolean;
  host: string;
  port: number;
  realm: string;
}

/** A web address's origin, or undefined when it isn't http(s). */
function webOrigin(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/** The realm as a site gave it, on one line and capped. */
function cleanRealm(realm: string): string {
  return (
    realm
      .slice(0, MAX_REALM_LENGTH)
      // eslint-disable-next-line no-control-regex -- control characters are what it removes
      .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
      .trim()
  );
}

/**
 * The question to put to the user for a `login` event in a tab showing
 * `pageUrl`, or undefined to refuse it unasked. As in Chrome, a page's
 * images, scripts and other loads from another site may not ask: only
 * pages and frames being opened, the page's own site, and a proxy.
 */
export function signInQuestion(
  details: LoginDetails,
  auth: LoginAuth,
  pageUrl: string,
): Omit<SignInPrompt, 'id'> | undefined {
  const realm = cleanRealm(auth.realm);
  const retry = !details.firstAuthAttempt;
  const opening = details.isRequestForNavigation;
  if (auth.isProxy) {
    const origin = `${auth.host}:${String(auth.port)}`.slice(0, 300);
    return { origin, realm, proxy: true, plain: false, retry, opening };
  }
  const origin = webOrigin(details.url);
  if (!origin) return undefined;
  const ownSite = origin === webOrigin(pageUrl);
  if (!details.isRequestForNavigation && !ownSite) return undefined;
  const plain = origin.startsWith('http:');
  return { origin, realm, proxy: false, plain, retry, opening };
}

/** A request waiting for the user, with what it ends with. */
export interface SignInRequest {
  question: Omit<SignInPrompt, 'id'>;
  /** Signs in with what the user typed, or cancels without it. */
  done(credentials?: Credentials): void;
}

/**
 * One tab's sign-in requests: it shows one at a time, first come first
 * asked. What the user types answers every request waiting for the same
 * site and realm, as Chromium would ask once for them all.
 */
export class SignInQueue {
  readonly #waiting: { request: SignInRequest; prompt: SignInPrompt }[] = [];
  readonly #show: (prompt: SignInPrompt | undefined) => void;
  #nextId = 1;

  constructor(show: (prompt: SignInPrompt | undefined) => void) {
    this.#show = show;
  }

  ask(request: SignInRequest): void {
    if (this.#waiting.length >= MAX_SIGN_INS_WAITING) {
      request.done();
      return;
    }
    const prompt = {
      id: `sign-in-${String(this.#nextId++)}`,
      ...request.question,
    };
    this.#waiting.push({ request, prompt });
    if (this.#waiting.length === 1) this.#show(prompt);
  }

  /**
   * The user signed in (`credentials`) or cancelled the request on show,
   * `id`; an older bar's answer does nothing.
   */
  answer(id: string, credentials?: Credentials): void {
    const first = this.#waiting[0];
    if (first?.prompt.id !== id) return;
    const same = (prompt: SignInPrompt) =>
      prompt.origin === first.prompt.origin &&
      prompt.realm === first.prompt.realm &&
      prompt.proxy === first.prompt.proxy;
    const answered = this.#waiting.filter((w) => same(w.prompt));
    const kept = this.#waiting.filter((w) => !same(w.prompt));
    this.#waiting.splice(0, this.#waiting.length, ...kept);
    for (const { request } of answered) request.done(credentials);
    this.#show(this.#waiting[0]?.prompt);
  }

  /** Cancels every request: the tab moved on or closed. */
  drop(): void {
    if (this.#waiting.length === 0) return;
    const dropped = this.#waiting.splice(0);
    for (const { request } of dropped) request.done();
    this.#show(undefined);
  }
}
