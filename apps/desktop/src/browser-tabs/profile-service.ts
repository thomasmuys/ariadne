import {
  ProfileList,
  type BrowserProfiles,
  type ProfileAction,
  type SavedProfiles,
} from './profiles.ts';
import { AGENT_PROFILE_ID, profilePartition } from './profiles.ts';
import { profileForLink } from './site-rules.ts';

export interface ProfileServiceOptions<S> {
  /** The profiles saved last time. */
  saved: SavedProfiles;
  /** Saves the profiles; may throw (disk full). */
  save: (profiles: SavedProfiles) => void;
  newId: () => string;
  /** Tells every window about a change. */
  broadcast: (profiles: BrowserProfiles) => void;
  /**
   * Closes a profile's tabs in every window and forgets what it kept, as
   * it is deleted or, for agents' own, cleared.
   */
  closeProfile: (profile: string) => void;
  /** Makes the session of a partition, set up for browsing. */
  openSession: (partition: string) => S;
  /** Clears a profile's cookies, storage, cache and site sign-ins. */
  clearPartition: (partition: string) => Promise<void>;
}

/**
 * The user's browser profiles and each one's session, made on first use.
 * A change is saved before windows hear of it, and undone when it cannot be.
 */
export class ProfileService<S> {
  readonly #options: ProfileServiceOptions<S>;
  #list: ProfileList;
  readonly #sessions = new Map<string, S>();

  constructor(options: ProfileServiceOptions<S>) {
    this.#options = options;
    this.#list = new ProfileList(options.saved, options.newId);
  }

  state(): BrowserProfiles {
    return this.#list.state();
  }

  /**
   * Where agents' tabs open: `asked`, the profile a run's identity names,
   * while it exists; otherwise agents' own profile unless the user chose
   * another in Settings › Browser.
   */
  agentProfile(asked?: string): string {
    if (
      asked !== undefined &&
      (asked === AGENT_PROFILE_ID || this.#list.get(asked))
    )
      return asked;
    return this.#list.state().agentProfile;
  }

  /**
   * The profile a link from another app opens in, by the site rules in
   * Settings › Browser; undefined when no rule covers it.
   */
  profileForLink(link: string): string | undefined {
    return profileForLink(link, this.#list.state().siteRules);
  }

  /** Throws when a window names a profile that no longer exists. */
  check(profile: string): void {
    if (profile !== AGENT_PROFILE_ID && !this.#list.get(profile)) {
      throw new Error('That profile no longer exists.');
    }
  }

  /** The session of a profile, made on first use; throws for an unknown one. */
  sessionOf(profile: string): S {
    this.check(profile);
    let made = this.#sessions.get(profile);
    if (!made) {
      made = this.#options.openSession(profilePartition(profile));
      this.#sessions.set(profile, made);
    }
    return made;
  }

  async act(action: ProfileAction): Promise<void> {
    if (action.type === 'clear-agent-profile') return this.#clearAgentProfile();
    const before = this.#list.state();
    const list = this.#list;
    if (action.type === 'create') list.create(action.name);
    else if (action.type === 'rename') {
      if (!list.rename(action.id, action.name)) return;
    } else if (action.type === 'agent-profile') {
      if (!list.setAgentProfile(action.id)) return;
    } else if (action.type === 'site-rule') {
      if (!list.setSiteRule(action.site, action.profile)) return;
    } else if (action.type === 'remove-site-rule') {
      if (!list.removeSiteRule(action.site)) return;
    } else list.delete(action.id);
    try {
      this.#options.save(list.saved());
    } catch (error) {
      this.#list = new ProfileList(before, this.#options.newId, before.version);
      throw error;
    }
    this.#options.broadcast(list.state());
    if (action.type !== 'delete') return;
    this.#options.closeProfile(action.id);
    this.#sessions.delete(action.id);
    // Sign-ins go with the profile. The profile is gone either way, so a
    // failed clear is not the user's error; its ids are never used again.
    await this.#options
      .clearPartition(profilePartition(action.id))
      .catch(() => undefined);
  }

  /**
   * Signs agents' own profile out of every site: its tabs close first, so
   * no page writes again while it clears. Its session stays, as an empty
   * one, for agents' next tab. A failed clear is the user's to hear about.
   */
  async #clearAgentProfile(): Promise<void> {
    this.#options.closeProfile(AGENT_PROFILE_ID);
    await this.#options.clearPartition(profilePartition(AGENT_PROFILE_ID));
  }
}
