import { BrowserProfileId } from '@ariadne/contracts';
import {
  cleanSite,
  MAX_SITE_RULES,
  MAX_SITE_TEXT,
  type SiteRule,
} from './site-rules.ts';

/**
 * Browser profiles: named sets of cookies, storage and sign-ins, so work and
 * personal browsing stay apart. Pure, so the renderer imports the types and
 * the naming rules are tested on their own; main keeps the list on disk.
 */

/** A profile the user made, or the one every install starts with. */
export interface BrowserProfile {
  id: string;
  name: string;
}

/** The profiles the user has, in the order they were made. */
export interface BrowserProfiles {
  /** Grows with every change, so a window keeps the newest. */
  version: number;
  profiles: BrowserProfile[];
  /** Where agents' tabs open: `AGENT_PROFILE_ID` or one of `profiles`. */
  agentProfile: string;
  /** Which profile opens links from other apps to a site, in the order added. */
  siteRules: SiteRule[];
}

/** What the profiles file keeps. */
export interface SavedProfiles {
  profiles: BrowserProfile[];
  /** Checked on load: an unknown profile means agents' own. */
  agentProfile?: unknown;
  /** Checked on load: rules for unknown profiles or sites are dropped. */
  siteRules?: unknown;
}

/**
 * The profile every install starts with. It keeps the session tabs used
 * before profiles existed, so nobody is signed out by the update.
 */
export const DEFAULT_PROFILE: BrowserProfile = {
  id: 'personal',
  name: 'Personal',
};

/**
 * Agents' own profile: signed out of everything at first, never listed among the
 * user's profiles. Agents' tabs open in it unless Settings › Browser points
 * them at one of the user's profiles, so a page an agent reads can't act in
 * the user's accounts.
 */
export const AGENT_PROFILE_ID = 'agent';

/** Most profiles one install keeps, the default included. */
export const MAX_PROFILES = 12;
/** Longest profile name. */
export const MAX_PROFILE_NAME = 40;

/** A profile's id: the default's, agents', or `p-` and a random part. */
export const isProfileId = (value: unknown): value is string =>
  BrowserProfileId.safeParse(value).success;

/** Where a profile's cookies and storage live (an Electron partition). */
export function profilePartition(id: string): string {
  // The default keeps the partition tabs used before profiles existed.
  return id === DEFAULT_PROFILE.id
    ? 'persist:browser'
    : `persist:browser-${id}`;
}

/** A name as stored: one line, trimmed, at most `MAX_PROFILE_NAME` long. */
export function cleanProfileName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_PROFILE_NAME).trim();
}

/**
 * The profile a new tab opens in when none is named: the active tab's, so
 * new tabs stay in the profile the user is in. Agents' profile is not the
 * user's to browse in, so a tab opened from one of its tabs gets the default.
 */
export function profileForNewTab(activeProfile: string | undefined): string {
  return activeProfile && activeProfile !== AGENT_PROFILE_ID
    ? activeProfile
    : DEFAULT_PROFILE.id;
}

/** What a window asks to change about the profiles. */
export type ProfileAction =
  | { type: 'create'; name: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'delete'; id: string }
  /** Where agents' tabs open from now on. */
  | { type: 'agent-profile'; id: string }
  /** Signs agents' own profile out of everything, closing its tabs. */
  | { type: 'clear-agent-profile' }
  /** Links from other apps to `site` open in `profile`, replacing its rule. */
  | { type: 'site-rule'; site: string; profile: string }
  | { type: 'remove-site-rule'; site: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** A window's message as a `ProfileAction`, or undefined when it is not one. */
export function parseProfileAction(value: unknown): ProfileAction | undefined {
  if (!isRecord(value)) return undefined;
  const { type, id, name } = value;
  if (type === 'create' && typeof name === 'string') {
    return { type, name: name.slice(0, MAX_PROFILE_NAME * 4) };
  }
  if (type === 'rename' && isProfileId(id) && typeof name === 'string') {
    return { type, id, name: name.slice(0, MAX_PROFILE_NAME * 4) };
  }
  if (type === 'delete' && isProfileId(id)) return { type, id };
  if (type === 'agent-profile' && isProfileId(id)) return { type, id };
  if (type === 'clear-agent-profile') return { type };
  return parseSiteRuleAction(value);
}

/** A window's change to the site rules, or undefined when it is not one. */
function parseSiteRuleAction(
  value: Record<string, unknown>,
): ProfileAction | undefined {
  const { type, site, profile } = value;
  if (typeof site !== 'string') return undefined;
  // A rule takes no more than this; the rest need not be kept.
  const text = site.slice(0, MAX_SITE_TEXT + 1);
  if (type === 'site-rule' && isProfileId(profile)) {
    return { type, site: text, profile };
  }
  if (type === 'remove-site-rule') return { type, site: text };
  return undefined;
}

/**
 * The user's profiles and the rules for changing them: names are needed and
 * unique (ignoring case), and the default profile always stays. Also where
 * agents' tabs open, which goes back to agents' own profile when the
 * profile chosen for them is deleted, and the site rules for links from
 * other apps, which go with their profile.
 */
export class ProfileList {
  #profiles: BrowserProfile[];
  #version: number;
  #agentProfile: string = AGENT_PROFILE_ID;
  #siteRules: SiteRule[] = [];
  readonly #newId: () => string;

  /** `version` carries on from a list this one replaces. */
  constructor(saved: SavedProfiles, newId: () => string, version = 0) {
    this.#newId = newId;
    this.#version = version;
    this.#profiles = [DEFAULT_PROFILE];
    for (const profile of saved.profiles) {
      const name = cleanProfileName(profile.name);
      if (!isProfileId(profile.id) || profile.id === AGENT_PROFILE_ID) continue;
      if (!name || this.#profiles.length >= MAX_PROFILES) continue;
      if (profile.id === DEFAULT_PROFILE.id) {
        if (!this.#nameTaken(name, profile.id)) {
          this.#profiles[0] = { id: profile.id, name };
        }
      } else if (!this.get(profile.id) && !this.#nameTaken(name)) {
        this.#profiles.push({ id: profile.id, name });
      }
    }
    const agents = saved.agentProfile;
    if (typeof agents === 'string' && this.get(agents)) {
      this.#agentProfile = agents;
    }
    if (Array.isArray(saved.siteRules)) {
      for (const rule of saved.siteRules.slice(0, MAX_SITE_RULES)) {
        this.#loadRule(rule);
      }
    }
  }

  #loadRule(rule: unknown): void {
    if (!isRecord(rule)) return;
    const { site, profile } = rule;
    if (typeof site !== 'string' || typeof profile !== 'string') return;
    const clean = cleanSite(site);
    if (!clean || !this.get(profile)) return;
    if (this.#siteRules.some((kept) => kept.site === clean)) return;
    this.#siteRules.push({ site: clean, profile });
  }

  get(id: string): BrowserProfile | undefined {
    return this.#profiles.find((profile) => profile.id === id);
  }

  state(): BrowserProfiles {
    return {
      version: this.#version,
      profiles: this.#profiles.map((profile) => ({ ...profile })),
      agentProfile: this.#agentProfile,
      siteRules: this.#siteRules.map((rule) => ({ ...rule })),
    };
  }

  /** What the profiles file keeps. */
  saved(): SavedProfiles {
    const { profiles, agentProfile, siteRules } = this.state();
    return { profiles, agentProfile, siteRules };
  }

  /**
   * Sends links from other apps to `siteText` to a profile, replacing the
   * site's rule; false when it already goes there. Throws with words for
   * the user.
   */
  setSiteRule(siteText: string, profile: string): boolean {
    const site = cleanSite(siteText);
    if (!site) {
      throw new Error('Type a site, such as contoso.com or *.contoso.com.');
    }
    if (!this.get(profile)) throw new Error('That profile no longer exists.');
    const at = this.#siteRules.findIndex((rule) => rule.site === site);
    if (at < 0 && this.#siteRules.length >= MAX_SITE_RULES) {
      throw new Error(`Ariadne keeps ${MAX_SITE_RULES} site rules at most.`);
    }
    if (this.#siteRules[at]?.profile === profile) return false;
    if (at < 0) this.#siteRules.push({ site, profile });
    else this.#siteRules[at] = { site, profile };
    this.#version++;
    return true;
  }

  /** Forgets a site's rule; false when it has none. */
  removeSiteRule(site: string): boolean {
    const before = this.#siteRules.length;
    this.#siteRules = this.#siteRules.filter((rule) => rule.site !== site);
    if (this.#siteRules.length === before) return false;
    this.#version++;
    return true;
  }

  /** Points agents' tabs at a profile; false when they already use it. */
  setAgentProfile(id: string): boolean {
    if (id !== AGENT_PROFILE_ID && !this.get(id)) {
      throw new Error('That profile no longer exists.');
    }
    if (id === this.#agentProfile) return false;
    this.#agentProfile = id;
    this.#version++;
    return true;
  }

  /** Adds a profile and returns it; throws with words for the user. */
  create(name: string): BrowserProfile {
    if (this.#profiles.length >= MAX_PROFILES) {
      throw new Error(`Ariadne keeps ${MAX_PROFILES} profiles at most.`);
    }
    const profile = { id: this.#newId(), name: this.#checkName(name) };
    if (!isProfileId(profile.id) || this.get(profile.id)) {
      throw new Error('Could not make the profile. Try again.');
    }
    this.#profiles.push(profile);
    this.#version++;
    return profile;
  }

  /** Renames a profile; false when the name did not change. */
  rename(id: string, name: string): boolean {
    const at = this.#profiles.findIndex((profile) => profile.id === id);
    const profile = this.#profiles[at];
    if (!profile) throw new Error('That profile no longer exists.');
    const clean = this.#checkName(name, id);
    if (clean === profile.name) return false;
    this.#profiles[at] = { ...profile, name: clean };
    this.#version++;
    return true;
  }

  /** Removes a profile; the default one stays. */
  delete(id: string): void {
    if (id === DEFAULT_PROFILE.id) {
      throw new Error(`The ${this.#profiles[0]!.name} profile always stays.`);
    }
    const before = this.#profiles.length;
    this.#profiles = this.#profiles.filter((profile) => profile.id !== id);
    if (this.#profiles.length === before) {
      throw new Error('That profile no longer exists.');
    }
    if (this.#agentProfile === id) this.#agentProfile = AGENT_PROFILE_ID;
    this.#siteRules = this.#siteRules.filter((rule) => rule.profile !== id);
    this.#version++;
  }

  #nameTaken(name: string, except?: string): boolean {
    const key = name.toLocaleLowerCase();
    return this.#profiles.some(
      (profile) =>
        profile.id !== except && profile.name.toLocaleLowerCase() === key,
    );
  }

  #checkName(name: string, except?: string): string {
    const clean = cleanProfileName(name);
    if (!clean) throw new Error('Give the profile a name.');
    if (this.#nameTaken(clean, except)) {
      throw new Error(`There is already a profile called ${clean}.`);
    }
    return clean;
  }
}
