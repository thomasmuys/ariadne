import { z } from 'zod';
import { MAX_CLIP_MARKDOWN, MAX_CLIP_TITLE } from './clips.ts';
import { BrowserProfileId } from './browser-profile.ts';
import { WebUrl } from './links.ts';

/**
 * Agents use the app's web tabs through the host: the host asks the desktop
 * app that serves the browser (`browser.request`), and the app answers with
 * `browser.answer`. Everything a page gives is untrusted.
 */

/** A web tab as agents name it: unique across the app's windows. */
export const AgentTabId = z
  .string()
  .regex(/^[A-Za-z0-9.:_-]{1,64}$/, 'Not a tab id');

/** Longest web address in an answer. */
export const MAX_AGENT_URL = 2048;

/** Longest reason in an answer: why a page did not load, or a refusal. */
export const MAX_AGENT_ERROR = 500;

/** Most tabs one answer lists. */
export const MAX_AGENT_TABS = 500;

/** One web tab, as agents see it. */
export const AgentTab = z.object({
  id: AgentTabId,
  /** The page's address, or '' for a tab that has not loaded anything. */
  url: z.string().max(MAX_AGENT_URL),
  title: z.string().max(MAX_CLIP_TITLE),
  loading: z.boolean(),
  /** The tab shows in its window's tab row as the current one. */
  active: z.boolean(),
  /** An agent opened it, so agents may close it. */
  byAgent: z.boolean(),
  /** Why the page did not load. */
  error: z.string().max(MAX_AGENT_ERROR).optional(),
  /** Its page plays sound now, muted or not. */
  audible: z.boolean().optional(),
  /** Its sound is off; the user or an agent can turn it on again. */
  muted: z.boolean().optional(),
  /** Its site is muted, so it is quiet whatever else is set; unmuting the tab lasts until it leaves the site. */
  siteMuted: z.boolean().optional(),
});
export type AgentTab = z.infer<typeof AgentTab>;

/** What part of a page `read` gives: its main text, or what the user selected. */
export const TabPart = z.enum(['article', 'selection']);
export type TabPart = z.infer<typeof TabPart>;

/** What the host asks of the app's tabs for an agent. */
export const BrowserRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }),
  z.object({
    kind: z.literal('open'),
    url: WebUrl,
    /**
     * The browser profile the run's identity names for its agents; left
     * out, or gone from the app, the tab follows Settings › Browser.
     */
    profile: BrowserProfileId.optional(),
  }),
  z.object({ kind: z.literal('read'), id: AgentTabId, part: TabPart }),
  z.object({ kind: z.literal('close'), id: AgentTabId }),
  /** Turns a tab's sound off (`muted`) or on; any tab, the user's too. */
  z.object({ kind: z.literal('mute'), id: AgentTabId, muted: z.boolean() }),
]);
export type BrowserRequest = z.infer<typeof BrowserRequest>;

/** The app's answer to a `BrowserRequest`. */
export const BrowserAnswer = z.discriminatedUnion('kind', [
  /** For `list`. */
  z.object({
    kind: z.literal('tabs'),
    tabs: z.array(AgentTab).max(MAX_AGENT_TABS),
  }),
  /**
   * For `open`: the new tab once its page loaded, failed or took too long.
   * For `mute`: the tab as it is now.
   */
  z.object({ kind: z.literal('tab'), tab: AgentTab }),
  /** For `read`: the page's text as untrusted Markdown. */
  z.object({
    kind: z.literal('text'),
    url: z.string().max(MAX_AGENT_URL),
    title: z.string().max(MAX_CLIP_TITLE),
    markdown: z.string().max(MAX_CLIP_MARKDOWN),
    truncated: z.boolean(),
  }),
  /** For `close`. */
  z.object({ kind: z.literal('closed') }),
  /** Any request the app could not do, in words for the agent. */
  z.object({
    kind: z.literal('error'),
    message: z.string().max(MAX_AGENT_ERROR),
  }),
]);
export type BrowserAnswer = z.infer<typeof BrowserAnswer>;

/** Identifies one request until its answer. */
const RequestId = z.string().min(1).max(64);

export const BrowserMethods = {
  /**
   * This connection serves the browser to agents from now on, until it
   * closes or another one asks. The desktop app asks on every connect.
   */
  'browser.serve': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.object({ serving: z.literal(true) }),
  },
  /** Answers a `browser.request`; false when nothing waits for it any more. */
  'browser.answer': {
    params: z.object({ requestId: RequestId, answer: BrowserAnswer }),
    result: z.object({ accepted: z.boolean() }),
  },
} as const;

/** Events the host pushes about the browser. */
export const BrowserEvents = [
  /** Sent only to the connection that serves the browser. */
  z.object({
    type: z.literal('event'),
    event: z.literal('browser.request'),
    data: z.object({ requestId: RequestId, request: BrowserRequest }),
  }),
] as const;
