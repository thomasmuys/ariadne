/**
 * The user guide as the app ships it: every page of `guide/` turned into a
 * tree of allow-listed elements when the app is built (`build-guide.ts`),
 * read by main and drawn by the Help section. No HTML from the guide reaches
 * a window, so a guide page can't run scripts or load anything remote.
 */

/** The elements a guide page may hold; anything else is left out. */
export const GUIDE_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'p',
  'ul',
  'ol',
  'li',
  'strong',
  'em',
  's',
  'code',
  'pre',
  'a',
  'img',
  'blockquote',
  'hr',
  'br',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
] as const;
export type GuideTag = (typeof GUIDE_TAGS)[number];

/** Text, or an element with its children. */
export type GuideNode = string | GuideElement;

export interface GuideElement {
  tag: GuideTag;
  children: GuideNode[];
  /** A heading's anchor, the same as on the published guide. */
  id?: string;
  /** A link to another guide page, such as `use/pages`. */
  page?: string;
  /** The heading a link to a guide page points at. */
  anchor?: string;
  /** A link outside the guide (`https:` or `mailto:` only). */
  href?: string;
  /** An image: its name in `GuideBundle.images`. */
  src?: string;
  alt?: string;
}

/** One page of the guide, such as `use/pages`. */
export interface GuidePage {
  /** Its path in the guide, without `/` or `.md`: `use/pages`, `settings/index`. */
  path: string;
  /** Its first heading. */
  title: string;
  /** The contents group it is in, such as `Use Ariadne`. */
  group: string;
  /** Its name in the contents, which can be shorter than its title. */
  label: string;
  blocks: GuideNode[];
}

/** The whole guide, in contents order, with its screenshots. */
export interface GuideBundle {
  pages: GuidePage[];
  /** Screenshot name to its PNG bytes as base64. */
  images: Record<string, string>;
}

/** The text of a node and everything in it. */
export function guideText(node: GuideNode): string {
  if (typeof node === 'string') return node;
  return node.children.map(guideText).join('');
}
