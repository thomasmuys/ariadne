import type { InstallTool } from '@ariadne/contracts';

/**
 * The newest version of each AI tool, so Settings can offer an update.
 * Every tool publishes each release to npm under the same version number
 * its installer gives (`claude --version` says `2.1.3 (Claude Code)` for
 * npm's 2.1.3), so one small public request per tool tells; it sends
 * nothing about the user.
 */

/** Each tool's package on npm. */
export const NPM_PACKAGES: Record<InstallTool, string> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex',
  gemini: '@google/gemini-cli',
};

/** How long an answer is kept: releases come a few times a week. */
const KEEP_MS = 6 * 60 * 60 * 1000;
/** How long a failed lookup is kept, so a computer offline isn't asked again at once. */
const KEEP_FAILED_MS = 10 * 60 * 1000;
/** Longest a lookup may take. */
const LOOKUP_TIMEOUT_MS = 5_000;
/** Most of the answer read; npm's `latest` document is a few kilobytes. */
const MAX_ANSWER_BYTES = 256 * 1024;

/** Fetches a URL; tests pass a stand-in. */
export type Fetch = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<Response>;

/** Looks up the newest version of a tool; undefined when it can't tell. */
export type LatestVersion = (tool: InstallTool) => Promise<string | undefined>;

/**
 * A lookup of the newest versions that keeps each answer for a while.
 * Undefined when npm can't be reached or answers with no version.
 */
export function latestVersions(
  fetch: Fetch = globalThis.fetch,
  now: () => number = Date.now,
): LatestVersion {
  const kept = new Map<
    InstallTool,
    { until: number; answer: Promise<string | undefined> }
  >();
  return (tool) => {
    const hit = kept.get(tool);
    if (hit && hit.until > now()) return hit.answer;
    const answer = lookUp(fetch, tool);
    const entry = { until: now() + KEEP_MS, answer };
    kept.set(tool, entry);
    void answer.then((version) => {
      if (version === undefined) entry.until = now() + KEEP_FAILED_MS;
    });
    return answer;
  };
}

async function lookUp(
  fetch: Fetch,
  tool: InstallTool,
): Promise<string | undefined> {
  const signal = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
  try {
    const response = await fetch(
      `https://registry.npmjs.org/${NPM_PACKAGES[tool]}/latest`,
      { signal },
    );
    if (!response.ok) return undefined;
    const text = await cappedText(response);
    if (text === undefined) return undefined;
    const parsed: unknown = JSON.parse(text);
    const version =
      typeof parsed === 'object' && parsed !== null && 'version' in parsed
        ? parsed.version
        : undefined;
    return typeof version === 'string' && VERSION.test(version)
      ? version
      : undefined;
  } catch {
    // Offline, blocked or a broken answer: no update is offered, which is
    // what the user would see without this lookup.
    return undefined;
  }
}

/** The answer's text, or undefined when it is longer than it should be. */
async function cappedText(response: Response): Promise<string | undefined> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** A release version: numbers, with an optional pre-release part. */
const VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.]{1,40})?$/;

/**
 * Whether `latest` is newer than `installed`, by their numbers. A version
 * either can't be read from is never newer, so nothing is offered.
 */
export function isNewer(latest: string, installed: string): boolean {
  const a = numbers(latest);
  const b = numbers(installed);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    const x = a.parts[i] ?? 0;
    const y = b.parts[i] ?? 0;
    if (x !== y) return x > y;
  }
  // 1.2.0 is newer than 1.2.0-beta.1.
  return !a.pre && b.pre;
}

function numbers(
  version: string,
): { parts: number[]; pre: boolean } | undefined {
  const match = /^(\d{1,9})\.(\d{1,9})(?:\.(\d{1,9}))?(-\S+)?$/.exec(
    version.trim(),
  );
  if (!match) return undefined;
  return {
    parts: [match[1], match[2], match[3] ?? '0'].map(Number),
    pre: match[4] !== undefined,
  };
}
