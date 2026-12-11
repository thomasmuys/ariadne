/*
 * Folders that tools fill with generated files (a Unity project's
 * `Library`, Rust's `target`), left out of name search and the folder
 * index. A kind of project is recognised by its marker file, at any depth,
 * and its rule applies right next to that marker only, so a game's own
 * `Logs` folder elsewhere stays in.
 */

/** A kind of project: the file that marks it and the folders its tools fill. */
interface ProjectKind {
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
  // Unity
  {
    marker: 'ProjectSettings/ProjectVersion.txt',
    generated: ['Library', 'Temp', 'Obj', 'Logs', 'UserSettings'],
  },
  // Unreal
  {
    marker: '*.uproject',
    generated: ['Intermediate', 'Saved', 'DerivedDataCache', 'Binaries'],
  },
  // Godot
  { marker: 'project.godot', generated: ['.godot'] },
  // .NET
  { marker: '*.csproj', generated: ['bin', 'obj'] },
  // Rust
  { marker: 'Cargo.toml', generated: ['target'] },
  // A Python virtual environment is generated as a whole.
  { marker: 'pyvenv.cfg', generated: ['.'] },
  // Gradle
  { marker: 'settings.gradle', generated: ['build', '.gradle'] },
  { marker: 'settings.gradle.kts', generated: ['build', '.gradle'] },
];

/** Folders left out wherever they are. */
const GENERATED_EVERYWHERE = new Set(['node_modules', '__pycache__']);

/**
 * Names compare ignoring case: Windows and macOS do, and Unity writes
 * `obj` as often as `Obj`.
 */
const fold = (name: string) => name.toLowerCase();

const KINDS = PROJECT_KINDS.map(({ marker, generated }) => ({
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

/**
 * The generated folders a file implies, as `{root, names}`: `root` is the
 * project's folder (relative, with `/`, '' for the top), when `path` is a
 * marker. `names` are folded.
 */
function rulesOf(path: string): { root: string; names: readonly string[] }[] {
  const parts = path.split('/').map(fold);
  const found: { root: string; names: readonly string[] }[] = [];
  for (const kind of KINDS) {
    const start = parts.length - kind.parts.length;
    if (start < 0) continue;
    if (!kind.parts.every((part, i) => partMatches(part, parts[start + i]!)))
      continue;
    found.push({
      root: parts.slice(0, start).join('/'),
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
  readonly #rules = new Map<string, Set<string>>();

  /** Notes `path` (relative, with `/`) if it is a marker file. */
  noteFile(path: string): void {
    for (const { root, names } of rulesOf(path)) {
      const kept = this.#rules.get(root) ?? new Set<string>();
      for (const name of names) kept.add(name);
      this.#rules.set(root, kept);
    }
  }

  /**
   * Whether the folder at `path` (relative, with `/`) is generated, from the
   * markers noted so far. Its parents are not looked at.
   */
  isGenerated(path: string): boolean {
    const folded = fold(path);
    const cut = folded.lastIndexOf('/');
    const name = folded.slice(cut + 1);
    if (GENERATED_EVERYWHERE.has(name)) return true;
    const parent = cut < 0 ? '' : folded.slice(0, cut);
    return (
      (this.#rules.get(parent)?.has(name) ?? false) ||
      (this.#rules.get(folded)?.has('.') ?? false)
    );
  }

  /** Whether a file at `path` lies inside a generated folder. */
  holds(path: string): boolean {
    for (
      let cut = path.indexOf('/');
      cut >= 0;
      cut = path.indexOf('/', cut + 1)
    ) {
      if (this.isGenerated(path.slice(0, cut))) return true;
    }
    return false;
  }
}

/** `files` (relative, with `/`) without those in generated folders. */
export function withoutGenerated(files: readonly string[]): string[] {
  const generated = new GeneratedFolders();
  for (const file of files) generated.noteFile(file);
  return files.filter((file) => !generated.holds(file));
}
