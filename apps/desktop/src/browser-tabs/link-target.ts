import { ChoiceFile } from './choice-file.ts';

/**
 * Where web links clicked in Ariadne open (Settings › Browser): a new tab of
 * its own browser, or the computer's default browser.
 */
export type LinkTarget = 'ariadne' | 'system';

/** Ariadne's own tabs, unless the user chose otherwise. */
export const DEFAULT_LINK_TARGET: LinkTarget = 'ariadne';

export const isLinkTarget = (value: unknown): value is LinkTarget =>
  value === 'ariadne' || value === 'system';

/**
 * The chosen link target, kept as JSON in the app's data folder and read
 * once. A missing or unreadable file means the default.
 */
export class LinkTargetStore extends ChoiceFile<LinkTarget> {
  constructor(file: string) {
    super({
      file,
      key: 'target',
      is: isLinkTarget,
      fallback: DEFAULT_LINK_TARGET,
    });
  }
}
