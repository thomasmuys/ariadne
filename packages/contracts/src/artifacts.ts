import { z } from 'zod';

/**
 * Artifacts: small, self-contained HTML pages the AI makes (a calculator, a
 * chart, a little tool), kept as items of their own and shown live in a
 * sandboxed frame, in the chat and embedded in pages. An artifact cannot
 * reach the network unless the user allows it, and never the workspace.
 */

export const ArtifactId = z.uuid();
export type ArtifactId = z.infer<typeof ArtifactId>;

/** How a page embeds an artifact: `[Title](ariadne:artifact/<id>)` alone in a paragraph. */
export const ARTIFACT_LINK_PREFIX = 'ariadne:artifact/';

/** Largest artifact, in characters of HTML. */
export const MAX_ARTIFACT_HTML_CHARS = 500_000;

/** Longest artifact title, in characters. */
export const MAX_ARTIFACT_TITLE_CHARS = 200;

/** A title as an artifact keeps it: on one line, cut to the limit. */
export function artifactTitle(title: string): string {
  return (
    title.replace(/\s+/g, ' ').trim().slice(0, MAX_ARTIFACT_TITLE_CHARS) ||
    'Untitled artifact'
  );
}

/** An artifact without its HTML, as lists and embeds show it. */
export const ArtifactSummary = z.object({
  id: ArtifactId,
  title: z.string(),
  /** True once the user lets it reach the web. */
  network: z.boolean(),
  createdAt: z.iso.datetime(),
  /** Changes with every change, so frames know to load it again. */
  updatedAt: z.iso.datetime(),
});
export type ArtifactSummary = z.infer<typeof ArtifactSummary>;

export const Artifact = ArtifactSummary.extend({
  html: z.string().max(MAX_ARTIFACT_HTML_CHARS),
});
export type Artifact = z.infer<typeof Artifact>;

/** URL scheme the desktop app serves artifacts from, each in its own sandbox. */
export const ARTIFACT_URL_SCHEME = 'ariadne-artifact';

/**
 * The address a frame loads an artifact from. `revision` (its `updatedAt`)
 * only makes the address change when the artifact does.
 */
export function artifactUrl(id: ArtifactId, revision = ''): string {
  const query = revision ? `?r=${encodeURIComponent(revision)}` : '';
  return `${ARTIFACT_URL_SCHEME}://artifact/${id}${query}`;
}

/** The artifact id in a URL made by `artifactUrl`, or undefined for anything else. */
export function artifactIdFromUrl(url: string): ArtifactId | undefined {
  const prefix = `${ARTIFACT_URL_SCHEME}://artifact/`;
  if (!url.startsWith(prefix)) return undefined;
  const parsed = ArtifactId.safeParse(url.slice(prefix.length).split('?')[0]);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The Electron partition an artifact's view runs in. Offline artifacts get
 * one whose connections all go to a proxy that does not exist, so even
 * WebRTC, which no Content-Security-Policy covers, reaches nothing.
 */
export function artifactPartition(
  network: boolean,
): 'artifacts' | 'artifacts-web' {
  return network ? 'artifacts-web' : 'artifacts';
}

/** The channel an artifact's view reports the height its page needs on. */
export const ARTIFACT_HEIGHT_CHANNEL = 'artifact-height';

/** A height an artifact's view reports, in pixels. */
export const ArtifactHeight = z.number().nonnegative();

export const ArtifactMethods = {
  /** Every artifact, most recently changed first, without their HTML. */
  'artifacts.list': {
    params: z.object({}).default({}),
    result: z.array(ArtifactSummary),
  },
  'artifacts.get': {
    params: z.object({ id: ArtifactId }),
    result: Artifact,
  },
  /** Lets an artifact reach the web, or takes that back. */
  'artifacts.setNetwork': {
    params: z.object({ id: ArtifactId, network: z.boolean() }),
    result: ArtifactSummary,
  },
  /** Gives it another title; one that is blank or only spaces is refused. */
  'artifacts.rename': {
    params: z.object({
      id: ArtifactId,
      title: z
        .string()
        // Room for spaces and line breaks that `artifactTitle` folds away.
        .max(MAX_ARTIFACT_TITLE_CHARS * 2)
        .refine((title) => title.trim() !== '', 'Give it a title'),
    }),
    result: ArtifactSummary,
  },
  /** Deletes it for good. Pages that embed it then say it was deleted. */
  'artifacts.delete': {
    params: z.object({ id: ArtifactId }),
    result: z.object({ deleted: z.boolean() }),
  },
} as const;

/** Sent to every client, the one that made the change included. */
export const ArtifactEvents = [
  /** An artifact was made or changed. */
  z.object({
    type: z.literal('event'),
    event: z.literal('artifacts.changed'),
    data: z.object({ artifact: ArtifactSummary }),
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('artifacts.deleted'),
    data: z.object({ id: ArtifactId }),
  }),
] as const;

/** The page block that embeds an artifact, as pages store it. */
export const ARTIFACT_EMBED_NODE = 'artifactEmbed';
