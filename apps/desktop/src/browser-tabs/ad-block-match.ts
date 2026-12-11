import { Request, type FiltersEngine } from '@ghostery/adblocker';

/**
 * What the filter lists say about requests and pages: a request to
 * cancel or redirect, and the styles and scripts that hide a page's ads.
 * Pure: the engine and Electron's details are given.
 */

/** Electron's answer to a request: go on, cancel it, or load another URL instead. */
export interface RequestVerdict {
  cancel?: true;
  redirectURL?: string;
}

/** What a request says about itself, as Electron's `onBeforeRequest` gives it. */
export interface RequestDetails {
  id: number;
  url: string;
  resourceType: string;
  /** The page or frame that made the request, when it is known. */
  sourceUrl: string;
}

/**
 * Whether the lists cancel the request or swap it for a harmless stand-in
 * (a script that does nothing, which keeps pages that need it working).
 * A page's own address (the main frame) always loads.
 */
export function matchRequest(
  engine: FiltersEngine,
  details: RequestDetails,
): RequestVerdict {
  const request = Request.fromRawDetails({
    requestId: String(details.id),
    url: details.url,
    sourceUrl: details.sourceUrl,
    type: (details.resourceType || 'other') as Request['type'],
  });
  if (request.isMainFrame()) return {};
  const { redirect, match } = engine.match(request);
  if (redirect) return { redirectURL: redirect.dataUrl };
  return match ? { cancel: true } : {};
}

/** Most names of one kind a page may send at once. */
const MAX_DOM_NAMES = 5000;
/** Longest class, id or link kept from a page. */
const MAX_DOM_NAME_LENGTH = 1000;

/**
 * The classes, ids and links a page found (the preload's message), or
 * undefined for the first call before the page loaded. The page's own
 * scripts can't reach the preload, but a broken renderer could send
 * anything, so only short strings, and not too many, are kept.
 */
export interface DomNames {
  classes: string[];
  ids: string[];
  hrefs: string[];
  lifecycle?: string;
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const kept: string[] = [];
  for (const item of value.slice(0, MAX_DOM_NAMES) as unknown[]) {
    if (typeof item === 'string' && item.length <= MAX_DOM_NAME_LENGTH) {
      kept.push(item);
    }
  }
  return kept;
}

export function parseDomNames(value: unknown): DomNames | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const message = value as Record<string, unknown>;
  const lifecycle =
    typeof message.lifecycle === 'string' && message.lifecycle.length <= 50
      ? message.lifecycle
      : undefined;
  return {
    classes: names(message.classes),
    ids: names(message.ids),
    hrefs: names(message.hrefs),
    ...(lifecycle ? { lifecycle } : {}),
  };
}

/** The styles that hide ads on a page and the scripts that stop them. */
export interface Cosmetics {
  styles: string;
  scripts: string[];
}

/**
 * What to put in the page at `url`: on the first call (no `dom`), the
 * rules for its site; later, the rules for the classes and ids it found.
 */
export function cosmeticsFor(
  engine: FiltersEngine,
  url: string,
  dom: DomNames | undefined,
  caller: { frameId: number; processId: number },
): Cosmetics | undefined {
  const { hostname, domain } = Request.fromRawDetails({ url });
  const first = dom === undefined;
  const { active, styles, scripts } = engine.getCosmeticsFilters({
    domain,
    hostname,
    url,
    classes: dom?.classes,
    hrefs: dom?.hrefs,
    ids: dom?.ids,
    getBaseRules: first,
    getInjectionRules: first,
    getExtendedRules: false,
    getRulesFromHostname: first,
    getRulesFromDOM: !first,
    callerContext: { ...caller, lifecycle: dom?.lifecycle },
  });
  if (!active) return undefined;
  return { styles, scripts };
}
