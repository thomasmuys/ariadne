import {
  MAX_CLIP_MARKDOWN,
  MAX_CLIP_TITLE,
  webUrl,
  type CapturedWebPage,
} from '@ariadne/contracts';
import type { PageClip } from './browser-tabs/browser-state.ts';

/** A tab's page as quick capture offers it, if it is a web page. */
export function offeredWebPage(
  page: PageClip | undefined,
): CapturedWebPage | null {
  const url = page && webUrl(page.url);
  if (!page || !url) return null;
  return {
    url,
    title: page.title.slice(0, MAX_CLIP_TITLE),
    selection:
      page.markdown.length > MAX_CLIP_MARKDOWN ? '' : page.markdown.trim(),
  };
}
