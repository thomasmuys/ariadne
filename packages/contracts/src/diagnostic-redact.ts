import {
  MAX_DIAGNOSTIC_DETAILS,
  MAX_DIAGNOSTIC_MESSAGE,
  MAX_DIAGNOSTIC_VALUE,
  type DiagnosticDetails,
} from './diagnostics.ts';

/**
 * Redaction for diagnostics, shared by every process: what may be kept of a
 * message or a value. Secrets (tokens, keys, passwords, cookies, secret
 * parts of links) and personal text (page and mail content, titles,
 * prompts) are replaced by their kind and size. The input is untrusted:
 * every pattern here is linear, and text is cut before it is searched.
 */

/** Names of details whose value is a secret. */
const SECRET_NAME =
  /(?:token|secret|passw(?:or)?d|pwd|api[-_]?key|apikey|authori[sz]ation|cookie|credential|session|signature|private[-_]?key)/i;
/** Short names that are a secret only as a whole word (`key=`, `sig=`). */
const SHORT_SECRET_NAME = /(?:pass|key|code|sig|auth|pin)/i;
/**
 * A secret's name, an equals sign or colon, and its value. A value that is
 * already a placeholder is left alone.
 */
const NAMED_SECRET = new RegExp(
  `\\b([\\w-]{0,30}${SECRET_NAME.source}[\\w-]{0,30}|${SHORT_SECRET_NAME.source})(["']?\\s{0,3}[=:]\\s{0,3})(?!\\[(?:secret|text|link|bytes|object)[,\\]])("[^"\\n]{0,500}"|'[^'\\n]{0,500}'|[^\\s,;&]{1,500})`,
  'gi',
);
/** Names of details whose value is someone's text. */
const TEXT_NAME =
  /(?:content|body|text|html|markdown|subject|snippet|prompt|title|query|note|description|answer|reply|selection|transcript)s?$/i;
/** Tokens known by their prefix: Anthropic and OpenAI, GitHub, Slack, Google, GitLab. */
const KNOWN_TOKEN =
  /\b(?:sk-[\w-]{16,200}|gh[pousr]_\w{20,200}|github_pat_\w{20,200}|xox[abprs]-[\w-]{10,200}|AIza[\w-]{30,200}|glpat-[\w-]{20,200})/g;

/** Most of a value searched for secrets; the rest is cut first. */
const MAX_SCANNED = 8000;
/** Most lines of a stack trace kept. */
const STACK_LINES = 12;
/** How deep a value's fields are followed. */
const MAX_DEPTH = 3;
/** Most items of one array kept. */
const MAX_ITEMS = 10;

/** What `placeholder` leaves, so a second pass keeps it as it is. */
const PLACEHOLDER =
  /^\[(?:secret|text|link|bytes|object), \d+(?: chars)?\]$|^\[object\]$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `[secret, 40 chars]`: what is left of a value that is not kept. */
export function placeholder(kind: string, value: string | number): string {
  const size = typeof value === 'number' ? value : value.length;
  return `[${kind}, ${size} chars]`;
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A link without its user, query and fragment, and with no secret in its path. */
function redactUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return placeholder('link', raw);
  }
  const path = url.pathname
    .split('/')
    .map((part) => redactWords(decodeSafely(part)))
    .join('/');
  const query = url.search || url.hash ? '?…' : '';
  return `${url.protocol}//${url.host}${path}${query}`;
}

function decodeSafely(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Long random-looking runs (keys, tokens, hashes) and e-mail addresses. */
function redactWords(text: string): string {
  return text
    .replace(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g, '[e-mail]')
    .replace(KNOWN_TOKEN, (token) => placeholder('secret', token))
    .replace(/eyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]{4,}/g, (jwt) =>
      placeholder('secret', jwt),
    )
    .replace(/[A-Za-z0-9_+=-]{24,}/g, (run) =>
      looksRandom(run) ? placeholder('secret', run) : run,
    );
}

/**
 * Whether a long run of letters and digits looks like a key or a token
 * rather than a name: one stretch of at least 16 characters between `-`
 * and `_` that has mixed case and digits, or is hex with digits and
 * letters (`private-0123…cdef`), or is 24 or more lower case letters with
 * many digits. `workspace-2026-12-10T12-00-00` is a name.
 */
function looksRandom(run: string): boolean {
  if (UUID.test(run)) return false;
  return run.split(/[-_]/).some((part) => {
    if (part.length < 16) return false;
    const digits = part.replace(/\D/g, '').length;
    if (digits === 0) return false;
    if (/[a-z]/.test(part) && /[A-Z]/.test(part)) return true;
    if (/^[0-9a-f]+$/i.test(part) && digits < part.length) return true;
    return part.length >= 24 && digits >= 6;
  });
}

/**
 * `text` with secrets and e-mail addresses replaced and cut to `max`
 * characters. Links keep their site and path only.
 */
export function redactText(text: string, max = MAX_DIAGNOSTIC_VALUE): string {
  const scanned = text.slice(0, MAX_SCANNED);
  const redacted = scanned
    // Credentials in a header or a command line: `Bearer abc…`.
    .replace(
      /\b(Bearer|Basic|Token)(\s+)[\w.~+/=-]{8,}/gi,
      (_all, kind: string, space: string) => `${kind}${space}[secret]`,
    )
    .replace(/https?:\/\/[^\s"'<>`]{1,2048}/gi, redactUrl)
    // `password=…`, `apiKey: "…"`.
    .replace(NAMED_SECRET, (all, name: string, sign: string, value: string) =>
      /^(?:Bearer|Basic|Token)$/i.test(value)
        ? all
        : `${name}${sign}${placeholder('secret', value)}`,
    );
  return cut(redactWords(redacted), max);
}

/** What a detail named `name` may keep of `value`. */
function redactValue(name: string, value: string): string {
  // Redacted once already, in the process that saw it.
  if (PLACEHOLDER.test(value)) return value;
  const last = name.split('.').pop() ?? name;
  if (SECRET_NAME.test(last) || isShortSecretName(last))
    return placeholder('secret', value);
  if (TEXT_NAME.test(last)) return placeholder('text', value);
  return redactText(value);
}

/** A detail named only `key` or `pass`; `code` is an error's code there. */
function isShortSecretName(name: string): boolean {
  return /^(?:pass|key|sig|auth|pin)$/i.test(name);
}

/** A detail's name, which can itself be an address or a token. */
export function redactName(name: string): string {
  return redactWords(name.slice(0, 200)).slice(0, 80) || 'value';
}

/** Details a client sent, each value redacted by its name. */
export function redactDetails(
  details: Readonly<Record<string, string>>,
): DiagnosticDetails {
  const kept: DiagnosticDetails = {};
  for (const [name, value] of Object.entries(details).slice(
    0,
    MAX_DIAGNOSTIC_DETAILS,
  )) {
    const key = redactName(name);
    kept[key] = redactValue(key, value);
  }
  return kept;
}

type Primitive = string | number | boolean | bigint | symbol | null;

function isPrimitive(value: unknown): value is Primitive {
  return (
    value === null || (typeof value !== 'object' && typeof value !== 'function')
  );
}

/** Collects a value's fields as flat details, redacted on the way. */
class Flattener {
  readonly details: DiagnosticDetails = {};
  #count = 0;
  readonly #seen = new Set<object>();

  add(name: string, value: unknown, depth = 0): void {
    if (this.#count >= MAX_DIAGNOSTIC_DETAILS) return;
    if (value === undefined || typeof value === 'function') return;
    if (isPrimitive(value)) {
      this.#put(name, value === null ? 'null' : value.toString());
      return;
    }
    if (this.#seen.has(value)) return;
    this.#seen.add(value);
    if (value instanceof Error) this.#error(name, value, depth);
    else if (ArrayBuffer.isView(value))
      this.#put(name, `[bytes, ${value.byteLength}]`, true);
    else if (value instanceof Date) this.#put(name, value.toISOString());
    else if (depth >= MAX_DEPTH) this.#put(name, '[object]', true);
    else if (Array.isArray(value))
      value
        .slice(0, MAX_ITEMS)
        .forEach((item, index) =>
          this.add(`${name}.${index}`, item, depth + 1),
        );
    else
      for (const [key, field] of Object.entries(value))
        this.add(name ? `${name}.${key}` : key, field, depth + 1);
  }

  #error(name: string, error: Error, depth: number): void {
    const prefix = name || 'error';
    this.#put(`${prefix}.name`, error.name);
    this.#put(`${prefix}.message`, error.message);
    const { code } = error as { code?: unknown };
    if (typeof code === 'string' || typeof code === 'number')
      this.#put(`${prefix}.code`, String(code));
    if (error.stack)
      this.#put(
        `${prefix}.stack`,
        error.stack.split('\n').slice(1, STACK_LINES).join('\n').trim(),
      );
    if (error.cause !== undefined && depth < MAX_DEPTH)
      this.add(`${prefix}.cause`, error.cause, depth + 1);
  }

  #put(name: string, value: string, kept = false): void {
    if (this.#count >= MAX_DIAGNOSTIC_DETAILS || value === '') return;
    this.#count++;
    const key = redactName(name);
    this.details[key] = kept ? value : redactValue(key, value);
  }
}

/**
 * A log call's arguments (`console.warn('[backups] backup failed', error)`)
 * as an entry's message and details, redacted. Strings and numbers join the
 * message; an error and the fields of objects become details.
 */
export function describeLogCall(values: readonly unknown[]): {
  message: string;
  details: DiagnosticDetails | undefined;
} {
  const words: string[] = [];
  const flat = new Flattener();
  for (const value of values) {
    if (typeof value === 'string' || typeof value === 'number')
      words.push(String(value));
    else if (value instanceof Error && lastEndsWithColon(words)) {
      // `Error occurred in handler for 'x':` and the error: say which.
      words.push(value.message);
      flat.add('error', value);
    } else flat.add(value instanceof Error ? 'error' : '', value);
  }
  const details = flat.details;
  return {
    message: redactText(words.join(' '), MAX_DIAGNOSTIC_MESSAGE),
    details: Object.keys(details).length > 0 ? details : undefined,
  };
}

/** Whether no words came yet, or the last ends in a colon. */
function lastEndsWithColon(words: readonly string[]): boolean {
  const last = words.at(-1);
  return last === undefined || last.trimEnd().endsWith(':');
}

/** `[backups] backup failed` as its source tag and the rest. */
export function splitSourceTag(message: string): {
  tag: string | undefined;
  rest: string;
} {
  const match = /^\[([a-z][a-z0-9-]{0,31})\]\s*/.exec(message);
  return match
    ? { tag: match[1], rest: message.slice(match[0].length) }
    : { tag: undefined, rest: message };
}
