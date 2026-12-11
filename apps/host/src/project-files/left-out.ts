import type { GeneratedFolder } from '@ariadne/contracts';
import ignore, { type Ignore } from 'ignore';
import { GeneratedFolders } from './generated.ts';

/*
 * What search leaves out of one linked folder: the generated folders its
 * projects' markers imply (see `generated.ts`), except those the user
 * switched back on, and the user's own folders and patterns, in
 * `.gitignore` syntax. Name search, search inside files and the Files
 * tree all ask this, so they always agree.
 */

/** A linked folder's own rules, kept with it in `project_folders`. */
export interface SearchRules {
  /** Folders and patterns left out, in `.gitignore` syntax. */
  leftOut: readonly string[];
  /** Generated folders (relative, with `/`) searched after all. */
  searched: readonly string[];
}

export const NO_RULES: SearchRules = { leftOut: [], searched: [] };

/** Most generated folders listed for one linked folder. */
const MAX_LISTED_GENERATED = 100;

/** Whether two sets of rules say the same. */
export function sameRules(a: SearchRules, b: SearchRules): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The folders and files one linked folder leaves out, from its rules and
 * the project markers noted so far. Paths are relative, with `/`. It also
 * remembers the generated folders it was asked about, for Settings.
 */
export class LeftOutFolders {
  readonly rules: SearchRules;
  /** The project markers noted so far. */
  readonly markers: GeneratedFolders;
  readonly #patterns: Ignore | undefined;
  /** Generated folders searched after all, folded as markers fold names. */
  readonly #searched: ReadonlySet<string>;
  readonly #met = new Map<string, GeneratedFolder>();

  constructor(rules: SearchRules, markers = new GeneratedFolders()) {
    this.rules = rules;
    this.markers = markers;
    // `ignore` compares ignoring case, as generated folders do, on every system.
    this.#patterns =
      rules.leftOut.length > 0 ? ignore().add([...rules.leftOut]) : undefined;
    this.#searched = new Set(rules.searched.map((path) => path.toLowerCase()));
  }

  /** The same markers under other rules. */
  withRules(rules: SearchRules): LeftOutFolders {
    return new LeftOutFolders(rules, this.markers);
  }

  /** Notes `path` if it is a project marker. */
  noteFile(path: string): void {
    this.markers.noteFile(path);
  }

  /**
   * Whether the folder at `path` is left out on its own account: generated
   * and not switched back on, or matched by a rule. Its parents are not
   * looked at.
   */
  leavesOutFolder(path: string): boolean {
    // The linked folder itself is switched off in Settings instead.
    if (path === '') return false;
    const project = this.markers.generatedBy(path);
    if (project !== undefined) {
      const searched = this.#searched.has(path.toLowerCase());
      this.#meet({ within: path, project, searched });
      if (!searched) return true;
    }
    return this.#patterns?.ignores(`${path}/`) ?? false;
  }

  /** Whether a rule leaves out the file at `path`, or a folder above it. */
  matchesRule(path: string): boolean {
    return this.#patterns?.ignores(path) ?? false;
  }

  /**
   * The user's own rule that leaves out the folder at `path` or one above
   * it, or undefined.
   */
  ruleFor(path: string): string | undefined {
    if (path === '') return undefined;
    return this.#patterns?.test(`${path}/`).rule?.pattern;
  }

  /** Whether the file (or folder) at `path` is left out, by itself or a folder above it. */
  leavesOut(path: string): boolean {
    if (this.matchesRule(path)) return true;
    for (
      let cut = path.indexOf('/');
      cut >= 0;
      cut = path.indexOf('/', cut + 1)
    ) {
      if (this.leavesOutFolder(path.slice(0, cut))) return true;
    }
    return false;
  }

  /** The generated folders asked about so far, outermost first. */
  generated(): GeneratedFolder[] {
    return [...this.#met.values()].sort((a, b) =>
      a.within.localeCompare(b.within),
    );
  }

  #meet(folder: GeneratedFolder): void {
    const key = folder.within.toLowerCase();
    if (this.#met.has(key) || this.#met.size >= MAX_LISTED_GENERATED) return;
    this.#met.set(key, folder);
  }
}

/** `files` without those left out, and what left them out. */
export function withoutLeftOut(
  files: readonly string[],
  rules: SearchRules,
): { files: string[]; leftOut: LeftOutFolders } {
  const leftOut = new LeftOutFolders(rules);
  for (const file of files) leftOut.noteFile(file);
  return { files: files.filter((file) => !leftOut.leavesOut(file)), leftOut };
}
