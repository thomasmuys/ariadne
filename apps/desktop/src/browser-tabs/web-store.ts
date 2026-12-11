import { dirname, isAbsolute, relative, sep } from 'node:path';
import { cleanLabel, EXTENSION_ID } from './extensions.ts';
import { isProfileId } from './profiles.ts';

/**
 * Extensions from the Chrome Web Store, kept in Ariadne's own folder: one
 * folder per profile, one per extension inside it (named by its id), and
 * one per version inside that (`1.2.3_0`), as `electron-chrome-web-store`
 * lays them out. Pure: main's store support reads its folders with these.
 */

/** A version's folder: its version, `_`, and a number Chrome adds. */
const VERSION_FOLDER = /^(\d{1,9}(?:\.\d{1,9}){0,3})_\d{1,9}$/;

/** Orders two dotted versions, up to four parts, as numbers. */
function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * The folder of the newest version among an extension's folders, or
 * undefined when none is one. Anything else (a download not finished) is
 * left out.
 */
export function newestVersionFolder(names: string[]): string | undefined {
  let newest: { name: string; version: string } | undefined;
  for (const name of names) {
    const version = VERSION_FOLDER.exec(name)?.[1];
    if (!version) continue;
    if (!newest || compareVersions(version, newest.version) > 0) {
      newest = { name, version };
    }
  }
  return newest?.name;
}

/**
 * The extension's own folder for a version loaded from `path`, when that
 * lies in a profile's store folder `root` (`root/id/version`); undefined
 * for any other folder, such as one the user added.
 */
export function storeFolderOf(path: string, root: string): string | undefined {
  const inside = relative(root, path);
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return;
  const parts = inside.split(sep);
  if (parts.length !== 2 || !VERSION_FOLDER.test(parts[1] ?? '')) return;
  return dirname(path);
}

/**
 * Whether `folder` is an extension's folder in a profile's part of the
 * store folder `root` (`root/profile/id`), and so safe to delete.
 */
export function isStoreFolder(folder: string, root: string): boolean {
  const inside = relative(root, folder);
  if (!inside || isAbsolute(inside)) return false;
  const [profile, id, ...rest] = inside.split(sep);
  return (
    rest.length === 0 && isProfileId(profile) && EXTENSION_ID.test(id ?? '')
  );
}

/** A host permission that reaches every site. */
const EVERY_SITE = new Set([
  '<all_urls>',
  '*://*/*',
  'http://*/*',
  'https://*/*',
]);

/** What an extension asks to use, as the question before installing it says. */
export function installQuestion(
  name: string,
  profileName: string,
  manifest: unknown,
): { message: string; detail: string } {
  const label = cleanLabel(name) || 'this extension';
  const record =
    typeof manifest === 'object' && manifest !== null
      ? (manifest as Record<string, unknown>)
      : {};
  const scripts = Array.isArray(record.content_scripts)
    ? (record.content_scripts as unknown[])
    : [];
  const asked: unknown[] = [
    record.permissions,
    record.host_permissions,
    ...scripts.map((script) =>
      typeof script === 'object' && script !== null
        ? (script as { matches?: unknown }).matches
        : undefined,
    ),
  ]
    .filter(Array.isArray)
    .flat();
  const everySite = asked.some(
    (item) => typeof item === 'string' && EVERY_SITE.has(item),
  );
  const reach = everySite
    ? 'It can read and change what you see on every site you visit in this profile.'
    : 'It runs in this profile’s tabs.';
  return {
    message: `Add “${label}” to ${cleanLabel(profileName)}?`,
    detail: `${reach} It updates by itself from the Chrome Web Store. Turn it off or remove it in Settings › Browser › Extensions.`,
  };
}
