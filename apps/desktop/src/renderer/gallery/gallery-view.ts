/**
 * The component gallery: every shared control, mark and surface in its
 * states, on one page, for checking a restyle in both themes and at 760 px.
 * Developers open it with Open component gallery in Ctrl+K; packaged
 * builds leave it out (`views.ts`), and it has no sidebar row.
 */
import { button, el } from '../dom.ts';
import type { MainAreaView, MainViewPlugin } from '../main-view.ts';
import { createViewHead } from '../view-head.ts';
import { CHART_SECTIONS } from './charts.ts';
import { CONTROL_SECTIONS } from './controls.ts';
import { MARK_SECTIONS, TOKEN_SECTIONS } from './marks.ts';
import type { GallerySection } from './specimen.ts';
import { SURFACE_SECTIONS } from './surfaces.ts';
import { createThemeLine, type GalleryThemeApi } from './theme-line.ts';

/**
 * The gallery's sections, in the order the page lists them. A function, not
 * a list, so a packaged build drops the gallery whole (`views.ts`).
 */
function gallerySections(): GallerySection[] {
  return [
    ...TOKEN_SECTIONS,
    ...CONTROL_SECTIONS,
    ...MARK_SECTIONS,
    ...CHART_SECTIONS,
    ...SURFACE_SECTIONS,
  ];
}

const INTRO =
  'Every shared component in its states. Switch themes, accents and contrast with Ctrl K (Switch to dark theme, Switch accent to Indigo, Turn on high contrast) or in Settings › Appearance.';

export interface GalleryOptions {
  root: HTMLElement;
  api: GalleryThemeApi;
  /** Opens Settings › Appearance, where the theme and colours are set. */
  openAppearance(): void;
}

/** A section with its heading, drawn on the gallery's first show. */
function drawSection(
  { id, title, draw }: GallerySection,
  onHide: (close: () => void) => void,
): HTMLElement {
  const heading = el('h2', {
    id: `${id}-title`,
    className: 'gallery-title',
    textContent: title,
    tabIndex: -1,
  });
  const section = el('section', { id, className: 'gallery-section' }, heading);
  section.setAttribute('aria-labelledby', heading.id);
  section.append(...draw(onHide));
  return section;
}

/**
 * Links to each section, so a check can jump straight to one. They move
 * within the view and its focus, never the window's address.
 */
function contents(
  root: HTMLElement,
  sections: readonly GallerySection[],
): HTMLElement {
  const nav = el(
    'nav',
    { className: 'gallery-contents' },
    ...sections.map(({ id, title }) =>
      el('a', { href: `#${id}`, textContent: title }),
    ),
  );
  nav.setAttribute('aria-label', 'Gallery sections');
  nav.addEventListener('click', (event) => {
    const link = (event.target as Element).closest('a');
    if (!link) return;
    event.preventDefault();
    const heading = root.querySelector<HTMLElement>(
      `${link.getAttribute('href') ?? ''}-title`,
    );
    heading?.scrollIntoView({ block: 'start' });
    heading?.focus();
  });
  return nav;
}

export function createGalleryView({
  root,
  api,
  openAppearance,
}: GalleryOptions): MainAreaView<never> {
  let drawn = false;
  const head = createViewHead(
    button('Appearance settings', () => openAppearance(), {
      className: 'quiet small',
    }),
  );
  head.title.textContent = 'Component gallery';
  const themeLine = createThemeLine(api);
  /** Closes what a specimen opened over the window, such as a dialog. */
  const closers: (() => void)[] = [];

  function draw(): void {
    const sections = gallerySections();
    root.replaceChildren(
      head.element,
      el('p', { className: 'gallery-intro', textContent: INTRO }),
      themeLine.element,
      contents(root, sections),
      ...sections.map((section) =>
        drawSection(section, (close) => closers.push(close)),
      ),
    );
    drawn = true;
  }

  return {
    get visible() {
      return !root.hidden;
    },
    show() {
      if (!drawn) draw();
      themeLine.follow();
      root.hidden = false;
      head.title.focus();
    },
    hide() {
      themeLine.stop();
      for (const close of closers) close();
      root.hidden = true;
    },
  };
}

/** The gallery as a view of the main window, opened only from Ctrl+K. */
export const galleryView: MainViewPlugin = {
  spec: {
    name: 'gallery',
    label: 'component gallery',
    title: 'See every shared component in its states',
    region: 'Component gallery',
    className: 'view wide gallery',
    needsHost: false,
    rowless: true,
    keywords: ['components', 'design', 'styles', 'developer'],
  },
  mount: (root, shell) =>
    createGalleryView({
      root,
      api: shell.api,
      openAppearance: () => shell.commands.run('settings.appearance'),
    }),
};
