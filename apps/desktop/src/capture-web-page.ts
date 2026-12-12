import {
  MAX_CLIP_MARKDOWN,
  MAX_CLIP_TITLE,
  webUrl,
  type CapturedWebPage,
} from '@ariadne/contracts';
import type { PageClip } from './browser-tabs/browser-state.ts';

/** A cut selection carries its original text, or null if even a page can't hold it. */
export interface OfferedWebPage extends CapturedWebPage {
  fullSelection?: string | null;
}

/** A tab's page as quick capture offers it, if it is a web page. */
export function offeredWebPage(
  page: PageClip | undefined,
): OfferedWebPage | null {
  const url = page && webUrl(page.url);
  if (!page || !url) return null;
  return {
    url,
    title: page.title.slice(0, MAX_CLIP_TITLE),
    selection: page.markdown.slice(0, MAX_CLIP_MARKDOWN).trim(),
    ...(page.truncated || page.markdown.length > MAX_CLIP_MARKDOWN
      ? { fullSelection: page.fullSelection ?? null }
      : {}),
  };
}
