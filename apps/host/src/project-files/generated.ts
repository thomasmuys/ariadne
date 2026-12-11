/*
 * Folders that tools fill with generated files (a Unity project's
 * `Library`, Rust's `target`), left out of name search and the folder
 * index. A kind of project is recognised by its marker file, at any depth,
 * and its rule applies right next to that marker only, so a game's own
 * `Logs` folder elsewhere stays in.
 */

/** A kind of project: the file that marks it and the folders its tools fill. */
interface ProjectKind {
  /** The kind's name, as Settings shows it. */
  name: string;
  /**
   * The marker, relative to the project's folder, with `/`. A last part
   * starting with `*` matches any file name ending in the rest.
   */
  marker: string;
  /** Folders next to the marker that hold generated files; `.` is the project's folder itself. */
  generated: readonly string[];
}

/** Adding a kind of project is one line here. */
const PROJECT_KINDS: readonly ProjectKind[] = [
  {
    name: 'Unity',
    marker: 'ProjectSettings/ProjectVersion.txt',
    generated: ['Library', 'Temp', 'Obj', 'Logs', 'UserSettings'],
  },
  {
    name: 'Unreal',
    marker: '*.uproject',
    generated: ['Intermediate', 'Saved', 'DerivedDataCache', 'Binaries'],
  },
  { name: 'Godot', marker: 'project.godot', generated: ['.godot'] },
  { name: '.NET', marker: '*.csproj', generated: ['bin', 'obj'] },
  { name: 'Rust', marker: 'Cargo.toml', generated: ['target'] },
  // A Python virtual environment is generated as a whole.
  { name: 'Python', marker: 'pyvenv.cfg', generated: ['.'] },
  {
    name: 'Gradle',
    marker: 'settings.gradle',
    generated: ['build', '.gradle'],
  },
  {
    name: 'Gradle',
    marker: 'settings.gradle.kts',
    generated: ['build', '.gradle'],
  },
];

/** Folders left out wherever they are, with the kind that fills them. */
const GENERATED_EVERYWHERE = new Map([
  ['node_modules', 'Node.js'],
  ['__pycache__', 'Python'],
]);

/**
 * Names compare ignoring case: Windows and macOS do, and Unity writes
 * `obj` as often as `Obj`.
 */
const fold = (name: string) => name.toLowerCase();

const KINDS = PROJECT_KINDS.map(({ name, marker, generated }) => ({
  name,
  parts: marker.split('/').map(fold),
  generated: generated.map(fold),
}));

/** The markers that need a look inside a folder (`ProjectSettings/…`). */
export const NESTED_MARKERS: readonly string[] = PROJECT_KINDS.map(
  (kind) => kind.marker,
).filter((marker) => marker.includes('/'));

function partMatches(pattern: string, name: string): boolean {
  return pattern.startsWith('*')
    ? name.endsWith(pattern.slice(1)) && name.length > pattern.length - 1
    : name === pattern;
}

/** The generated folders one marker implies. */
interface MarkerRule {
  /** The project's folder (relative, with `/`, '' for the top). */
  root: string;
  /** The kind of project. */
  kind: string;
  /** Folded names of the folders inside `root` it fills. */
  names: readonly string[];
}

/** The generated folders a file implies, when `path` is a marker. */
function rulesOf(path: string): MarkerRule[] {
  const parts = path.split('/').map(fold);
  const found: MarkerRule[] = [];
  for (const kind of KINDS) {
    const start = parts.length - kind.parts.length;
    if (start < 0) continue;
    if (!kind.parts.every((part, i) => partMatches(part, parts[start + i]!)))
      continue;
    found.push({
      root: parts.slice(0, start).join('/'),
      kind: kind.name,
      names: kind.generated,
    });
  }
  return found;
}

/**
 * Which folders are generated, from the markers found so far: each
 * project's folder (folded, relative) and the names left out inside it.
 */
export class GeneratedFolders {
  /** Each project's folder, and its generated folders' names with their kind. */
  readonly #rules = new Map<string, Map<string, string>>();

  /** Notes `path` (relative, with `/`) if it is a marker file. */
  noteFile(path: string): void {
    for (const { root, kind, names } of rulesOf(path)) {
      const kept = this.#rules.get(root) ?? new Map<string, string>();
      for (const name of names) if (!kept.has(name)) kept.set(name, kind);
      this.#rules.set(root, kept);
    }
  }

  /**
   * The kind of project that generated the folder at `path` (relative,
   * with `/`), from the markers noted so far, or undefined when it is not
   * generated. Its parents are not looked at.
   */
  generatedBy(path: string): string | undefined {
    const folded = fold(path);
    const cut = folded.lastIndexOf('/');
    const name = folded.slice(cut + 1);
    const parent = cut < 0 ? '' : folded.slice(0, cut);
    return (
      GENERATED_EVERYWHERE.get(name) ??
      this.#rules.get(parent)?.get(name) ??
      this.#rules.get(folded)?.get('.')
    );
  }

  isGenerated(path: string): boolean {
    return this.generatedBy(path) !== undefined;
  }
}
