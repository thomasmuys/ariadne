/**
 * How far web pages are zoomed, per site and profile. Pure apart from the
 * `save` it is given, so the steps and the file's rules are tested alone.
 */

/** Zoom in, out, or back to 100%. */
export type ZoomChange = 'in' | 'out' | 'reset';

/** The zoom factors Ctrl+plus and Ctrl+minus step through, as Chromium's. */
export const ZOOM_LEVELS = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4,
  5,
] as const;

const MIN_ZOOM = ZOOM_LEVELS[0];
const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1] ?? 1;
/** Sites remembered per profile; the longest unchanged are forgotten first. */
export const MAX_ZOOM_SITES = 500;
/** Profiles read from the file: the most there can be (`MAX_PROFILES`) and the agents' own. */
const MAX_ZOOM_PROFILES = 13;
/** Longest site name kept, as DNS allows. */
const MAX_SITE_LENGTH = 253;
/** Two factors this close are the same level. */
const EPSILON = 0.001;

/** The factor after `change`, from `factor`; it stays put at either end. */
export function zoomStep(factor: number, change: ZoomChange): number {
  if (change === 'reset') return 1;
  if (change === 'in') {
    return ZOOM_LEVELS.find((level) => level > factor + EPSILON) ?? MAX_ZOOM;
  }
  return ZOOM_LEVELS.findLast((level) => level < factor - EPSILON) ?? MIN_ZOOM;
}

/** A factor as the bar shows it: 1.25 is 125. */
export function zoomPercent(factor: number): number {
  return Math.round(factor * 100);
}

/** The site a page's zoom is kept for: its host name, as Chromium zooms by. */
export function siteOf(url: string): string | undefined {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return undefined;
    return hostname && hostname.length <= MAX_SITE_LENGTH
      ? hostname
      : undefined;
  } catch {
    return undefined;
  }
}

/** Each profile's zoomed sites, as kept in the zoom file. */
type Saved = Record<string, Record<string, number>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFactor = (value: unknown): value is number =>
  typeof value === 'number' &&
  value >= MIN_ZOOM &&
  value <= MAX_ZOOM &&
  value !== 1;

/** The zoom file's content, keeping only entries that make sense. */
export function parseZoomFile(data: unknown): Map<string, Map<string, number>> {
  const profiles = new Map<string, Map<string, number>>();
  const saved = isRecord(data) ? data.profiles : undefined;
  if (!isRecord(saved)) return profiles;
  for (const [profile, sites] of Object.entries(saved)) {
    if (profiles.size >= MAX_ZOOM_PROFILES) break;
    if (!isRecord(sites)) continue;
    const kept = new Map<string, number>();
    for (const [site, factor] of Object.entries(sites)) {
      if (kept.size >= MAX_ZOOM_SITES) break;
      if (site.length <= MAX_SITE_LENGTH && isFactor(factor)) {
        kept.set(site, factor);
      }
    }
    if (kept.size > 0) profiles.set(profile, kept);
  }
  return profiles;
}

export interface SiteZoom {
  /** How far `site` is zoomed in `profile`: 1 unless it was changed. */
  get(profile: string, site: string): number;
  set(profile: string, site: string, factor: number): void;
  /** Forgets a deleted profile's sites. */
  forget(profile: string): void;
  /** Called after a site's zoom changes, in whichever window. */
  onChange(listener: (profile: string, site: string) => void): () => void;
}

/**
 * The zoom of every site the user zoomed, by profile, shared by all windows
 * and saved after each change. Sites at 100% are not kept.
 */
export class ZoomStore implements SiteZoom {
  readonly #profiles: Map<string, Map<string, number>>;
  readonly #options: { save(data: { profiles: Saved }): void };
  readonly #listeners = new Set<(profile: string, site: string) => void>();

  constructor(options: {
    saved: unknown;
    save(data: { profiles: Saved }): void;
  }) {
    this.#profiles = parseZoomFile(options.saved);
    this.#options = options;
  }

  get(profile: string, site: string): number {
    return this.#profiles.get(profile)?.get(site) ?? 1;
  }

  set(profile: string, site: string, factor: number): void {
    if (Math.abs(this.get(profile, site) - factor) < EPSILON) return;
    const sites = this.#profiles.get(profile) ?? new Map<string, number>();
    // Deleted first, so the newest change is last and the oldest go first.
    sites.delete(site);
    if (isFactor(factor)) sites.set(site, factor);
    for (const oldest of sites.keys()) {
      if (sites.size <= MAX_ZOOM_SITES) break;
      sites.delete(oldest);
    }
    if (sites.size > 0) this.#profiles.set(profile, sites);
    else this.#profiles.delete(profile);
    // Pages zoom first: saving can fail, and must not stop that.
    for (const listener of this.#listeners) listener(profile, site);
    this.#write();
  }

  forget(profile: string): void {
    if (this.#profiles.delete(profile)) this.#write();
  }

  onChange(listener: (profile: string, site: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #write(): void {
    const profiles: Saved = {};
    for (const [profile, sites] of this.#profiles) {
      profiles[profile] = Object.fromEntries(sites);
    }
    this.#options.save({ profiles });
  }
}
