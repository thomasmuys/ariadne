/**
 * What web pages may use, per site and profile: the camera, microphone,
 * notifications, location and reading the clipboard, each allowed or
 * blocked once the user answered. Pure apart from the `save` it is given,
 * and imported by the renderer for its types and words.
 */

/** What a site can ask for. */
export const PERMISSION_KINDS = [
  'camera',
  'microphone',
  'notifications',
  'location',
  'clipboard-read',
] as const;
export type PermissionKind = (typeof PERMISSION_KINDS)[number];

/** The user's answer for one kind on one site. */
export type PermissionAnswer = 'allow' | 'block';
/** The user's answer on the bar: allow, block, or close it unanswered. */
export type PromptAnswer = PermissionAnswer | 'dismiss';
export type PermissionAnswers = Partial<
  Record<PermissionKind, PermissionAnswer>
>;

/** One site's answers in one profile. */
export interface SitePermission {
  profile: string;
  /** The site's origin, such as `https://meet.google.com`. */
  origin: string;
  answers: PermissionAnswers;
}

/** Every answer, by profile, each profile's newest first. `version` grows with each change. */
export interface SitePermissionsState {
  version: number;
  sites: SitePermission[];
}

/** A window forgets a site's answers, so it asks again. */
export interface SitePermissionAction {
  type: 'reset';
  profile: string;
  origin: string;
}

/** A screen or window a page may be shown, to share in a call. */
export interface ShareSource {
  /** Electron's id for it (`screen:0:0`, `window:42:0`). */
  id: string;
  /** "Entire screen", "Screen 2", or the window's title. */
  name: string;
  kind: 'screen' | 'window';
  /** A small picture of it, as base64 JPEG; empty when there is none. */
  thumbnail: string;
}

/**
 * A question on a tab's bar: what `origin` asks for. A request to share
 * the screen has `share`, the screens and windows to pick from, and no
 * `kinds`: it is asked every time and never remembered.
 */
export interface PermissionPrompt {
  id: string;
  origin: string;
  kinds: PermissionKind[];
  share?: ShareSource[];
}

/** Permissions every page gets without asking, agents' too. */
const ALWAYS = new Set(['fullscreen', 'clipboard-sanitized-write']);

/** Sites remembered per profile; the longest unchanged are forgotten first. */
export const MAX_PERMISSION_SITES = 500;
/** Profiles read from the file: the most there can be (`MAX_PROFILES`) and the agents' own. */
const MAX_PERMISSION_PROFILES = 13;
/** Longest origin kept: a scheme, a host name as long as DNS allows and a port. */
const MAX_ORIGIN_LENGTH = 300;
/** Longest profile id read from the file or a window. */
const MAX_PROFILE_LENGTH = 64;

/** The origin a page's permissions are kept for; web pages only. */
export function originOf(url: string): string | undefined {
  try {
    const { protocol, origin } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return undefined;
    return origin.length <= MAX_ORIGIN_LENGTH ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** An origin as the bar and lists show it: `meet.google.com`. */
export function siteName(origin: string): string {
  try {
    const { protocol, host } = new URL(origin);
    return protocol === 'https:' ? host : `${protocol}//${host}`;
  } catch {
    return origin;
  }
}

/**
 * What an Electron permission request asks for: `always` for what every
 * page gets, the kinds to answer, or undefined for anything else, which is
 * refused. A media request names the camera (`video`) and the microphone
 * (`audio`).
 */
export function requestedKinds(
  permission: string,
  mediaTypes: readonly string[] = [],
): 'always' | PermissionKind[] | undefined {
  if (ALWAYS.has(permission)) return 'always';
  if (permission === 'media') {
    const kinds: PermissionKind[] = [];
    if (mediaTypes.includes('video')) kinds.push('camera');
    if (mediaTypes.includes('audio')) kinds.push('microphone');
    return kinds.length > 0 ? kinds : undefined;
  }
  const kind = otherKind(permission);
  return kind && [kind];
}

/** The kind an Electron permission check is about, or `always`. */
export function checkedKind(
  permission: string,
  mediaType: string | undefined,
): 'always' | PermissionKind | undefined {
  if (ALWAYS.has(permission)) return 'always';
  if (permission === 'media') {
    if (mediaType === 'video') return 'camera';
    if (mediaType === 'audio') return 'microphone';
    return undefined;
  }
  return otherKind(permission);
}

function otherKind(permission: string): PermissionKind | undefined {
  if (permission === 'notifications') return 'notifications';
  if (permission === 'geolocation' || permission === 'geolocation-approximate')
    return 'location';
  if (permission === 'clipboard-read') return 'clipboard-read';
  return undefined;
}

/**
 * The answer to a request for `kinds`: refused if any is blocked, granted
 * if all are allowed, otherwise the kinds still to ask about.
 */
export function decide(
  answers: PermissionAnswers,
  kinds: readonly PermissionKind[],
): boolean | PermissionKind[] {
  if (kinds.some((kind) => answers[kind] === 'block')) return false;
  const open = kinds.filter((kind) => answers[kind] !== 'allow');
  return open.length === 0 ? true : open;
}

/**
 * What a check (`navigator.permissions`, `Notification.permission`) says.
 * Electron has no "ask" answer, only granted or denied, and a page told
 * denied never asks. So a kind not yet answered reads as granted: the
 * page then asks for it, and the request is what shows the question.
 * Reading the clipboard is the exception: a check alone lets a page read
 * it without a click, so only an answer allows it.
 */
export function checkAnswer(
  answers: PermissionAnswers,
  kind: PermissionKind,
): boolean {
  const answer = answers[kind];
  if (answer) return answer === 'allow';
  return kind !== 'clipboard-read';
}

/** What a site wants, as the bar says it: "use your camera and microphone". */
export function promptText(kinds: readonly PermissionKind[]): string {
  const has = (kind: PermissionKind) => kinds.includes(kind);
  const parts: string[] = [];
  if (has('camera') && has('microphone')) {
    parts.push('use your camera and microphone');
  } else if (has('camera')) parts.push('use your camera');
  else if (has('microphone')) parts.push('use your microphone');
  if (has('notifications')) parts.push('show notifications');
  if (has('location')) parts.push('know your location');
  if (has('clipboard-read')) parts.push('see text and images you copied');
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1) ?? ''}`;
}

/** A kind's name in lists. */
export const KIND_LABELS: Record<PermissionKind, string> = {
  camera: 'Camera',
  microphone: 'Microphone',
  notifications: 'Notifications',
  location: 'Location',
  'clipboard-read': 'Clipboard',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isKind = (value: string): value is PermissionKind =>
  (PERMISSION_KINDS as readonly string[]).includes(value);

const isOrigin = (value: unknown): value is string =>
  typeof value === 'string' && originOf(value) === value;

const isProfile = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= MAX_PROFILE_LENGTH;

/** A site's answers as read from the file, keeping only known kinds. */
function parseAnswers(value: unknown): PermissionAnswers {
  const answers: PermissionAnswers = {};
  if (!isRecord(value)) return answers;
  for (const [kind, answer] of Object.entries(value)) {
    if (isKind(kind) && (answer === 'allow' || answer === 'block')) {
      answers[kind] = answer;
    }
  }
  return answers;
}

type Sites = Map<string, PermissionAnswers>;

/** The permissions file's content, keeping only entries that make sense. */
export function parsePermissionFile(data: unknown): Map<string, Sites> {
  const profiles = new Map<string, Sites>();
  const saved = isRecord(data) ? data.profiles : undefined;
  if (!isRecord(saved)) return profiles;
  for (const [profile, sites] of Object.entries(saved)) {
    if (profiles.size >= MAX_PERMISSION_PROFILES) break;
    if (!isProfile(profile) || !isRecord(sites)) continue;
    const kept: Sites = new Map();
    for (const [origin, answers] of Object.entries(sites)) {
      if (kept.size >= MAX_PERMISSION_SITES) break;
      const parsed = parseAnswers(answers);
      if (isOrigin(origin) && Object.keys(parsed).length > 0) {
        kept.set(origin, parsed);
      }
    }
    if (kept.size > 0) profiles.set(profile, kept);
  }
  return profiles;
}

/** A window's message as a `SitePermissionAction`, or undefined. */
export function parseSitePermissionAction(
  value: unknown,
): SitePermissionAction | undefined {
  if (!isRecord(value) || value.type !== 'reset') return undefined;
  const { profile, origin } = value;
  if (!isProfile(profile) || !isOrigin(origin)) return undefined;
  return { type: 'reset', profile, origin };
}

/** The file as kept: each profile's sites and their answers. */
type Saved = Record<string, Record<string, PermissionAnswers>>;

/**
 * Every site's answers, by profile, shared by all windows and saved after
 * each change. A site with no answers left is not kept.
 */
export class SitePermissionStore {
  readonly #profiles: Map<string, Sites>;
  readonly #save: (data: { profiles: Saved }) => void;
  readonly #listeners = new Set<() => void>();
  #version = 0;

  constructor(options: {
    saved: unknown;
    save(data: { profiles: Saved }): void;
  }) {
    this.#profiles = parsePermissionFile(options.saved);
    this.#save = (data) => options.save(data);
  }

  /** What `origin` was answered in `profile`; empty when nothing yet. */
  answers(profile: string, origin: string): PermissionAnswers {
    return { ...this.#profiles.get(profile)?.get(origin) };
  }

  /** Keeps `answer` for each of `kinds` on the site. */
  set(
    profile: string,
    origin: string,
    kinds: readonly PermissionKind[],
    answer: PermissionAnswer,
  ): void {
    if (kinds.length === 0) return;
    const sites =
      this.#profiles.get(profile) ?? new Map<string, PermissionAnswers>();
    const answers = { ...sites.get(origin) };
    for (const kind of kinds) answers[kind] = answer;
    // Deleted first, so the newest change is last and the oldest go first.
    sites.delete(origin);
    sites.set(origin, answers);
    for (const oldest of sites.keys()) {
      if (sites.size <= MAX_PERMISSION_SITES) break;
      sites.delete(oldest);
    }
    this.#profiles.set(profile, sites);
    this.#changed();
  }

  /** Forgets every answer for the site, so it asks again. */
  reset(profile: string, origin: string): void {
    const sites = this.#profiles.get(profile);
    if (!sites?.delete(origin)) return;
    if (sites.size === 0) this.#profiles.delete(profile);
    this.#changed();
  }

  /** Forgets a deleted profile's sites. */
  forget(profile: string): void {
    if (this.#profiles.delete(profile)) this.#changed();
  }

  /** Every site's answers, by profile, each profile's newest change first. */
  state(): SitePermissionsState {
    const sites: SitePermission[] = [];
    for (const [profile, kept] of this.#profiles) {
      for (const [origin, answers] of kept) {
        sites.push({ profile, origin, answers: { ...answers } });
      }
    }
    return { version: this.#version, sites: sites.reverse() };
  }

  /** Called after any change, in whichever window. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(): void {
    this.#version++;
    // Windows hear first: saving can fail, and must not stop that.
    for (const listener of this.#listeners) listener();
    const profiles: Saved = {};
    for (const [profile, sites] of this.#profiles) {
      profiles[profile] = Object.fromEntries(sites);
    }
    this.#save({ profiles });
  }
}

/** A site's answers in a few words: "Camera allowed, Location blocked". */
export function answerSummary(answers: PermissionAnswers): string {
  return PERMISSION_KINDS.flatMap((kind) => {
    const answer = answers[kind];
    if (!answer) return [];
    return [
      `${KIND_LABELS[kind]} ${answer === 'allow' ? 'allowed' : 'blocked'}`,
    ];
  }).join(', ');
}
