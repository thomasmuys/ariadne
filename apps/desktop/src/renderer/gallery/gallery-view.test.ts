// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Appearance } from '../../appearance.ts';
import type { ThemeSource } from '../../theme.ts';
import { DatePicker } from '../date-picker/date-picker.ts';
import { Picker } from '../picker/picker.ts';
import { TimeField } from '../time-field/time-field.ts';
import { createGalleryView, galleryView } from './gallery-view.ts';

/** A stand-in for the bridge's theme and colours, with events to send. */
function fakeThemeApi() {
  const themeListeners = new Set<(theme: ThemeSource) => void>();
  const appearanceListeners = new Set<(appearance: Appearance) => void>();
  return {
    getTheme: vi.fn(() => Promise.resolve<ThemeSource>('light')),
    getAppearance: vi.fn(() =>
      Promise.resolve<Appearance>({
        accent: 'monochrome',
        contrast: 'standard',
        pageFont: 'sans',
        pageFamily: '',
      }),
    ),
    onTheme(listener: (theme: ThemeSource) => void) {
      themeListeners.add(listener);
      return () => themeListeners.delete(listener);
    },
    onAppearance(listener: (appearance: Appearance) => void) {
      appearanceListeners.add(listener);
      return () => appearanceListeners.delete(listener);
    },
    sendTheme: (theme: ThemeSource) => themeListeners.forEach((l) => l(theme)),
    sendAppearance: (appearance: Appearance) =>
      appearanceListeners.forEach((l) => l(appearance)),
    listeners: () => themeListeners.size + appearanceListeners.size,
  };
}

function openGallery() {
  const root = document.createElement('section');
  root.hidden = true;
  document.body.append(root);
  const api = fakeThemeApi();
  const openAppearance = vi.fn();
  const view = createGalleryView({ root, api, openAppearance });
  void view.show();
  return { root, view, api, openAppearance };
}

const section = (root: HTMLElement, title: string) =>
  [...root.querySelectorAll<HTMLElement>('.gallery-section')].find(
    (each) => each.querySelector('.gallery-title')?.textContent === title,
  )!;

afterEach(() => document.body.replaceChildren());

describe('the component gallery', () => {
  it('opens from the palette only, never a sidebar row', () => {
    expect(galleryView.spec.rowless).toBe(true);
    expect(galleryView.spec.needsHost).toBe(false);
  });

  it('shows every group the issue names, each with specimens and captions', () => {
    const { root } = openGallery();
    const titles = [...root.querySelectorAll('.gallery-title')].map(
      (heading) => heading.textContent,
    );
    expect(titles).toEqual([
      'Colour roles',
      'Type',
      'Icons',
      'Buttons',
      'Fields',
      'Pickers',
      'Checkboxes and switches',
      'Chips and badges',
      'Status and priority',
      'Charts',
      'Menus and popovers',
      'Dialogs and sheets',
      'Empty states',
      'Rows and cards',
    ]);
    for (const each of root.querySelectorAll('.gallery-section')) {
      const specimens = each.querySelectorAll('.gallery-specimen');
      expect(specimens.length).toBeGreaterThan(0);
      for (const specimen of specimens) {
        expect(specimen.querySelector('figcaption')?.textContent).not.toBe('');
      }
    }
  });

  it('opens on its title and draws once, keeping what was typed', () => {
    const { root, view } = openGallery();
    expect(root.hidden).toBe(false);
    expect(document.activeElement?.textContent).toBe('Component gallery');
    const field = root.querySelector<HTMLInputElement>('input.field')!;
    field.value = 'typed';
    view.hide();
    expect(view.visible).toBe(false);
    void view.show();
    expect(root.querySelector<HTMLInputElement>('input.field')).toBe(field);
    expect(field.value).toBe('typed');
  });

  it("draws pickers, dates and times with the app's own controls", () => {
    const { root } = openGallery();
    const pickers = section(root, 'Pickers');
    expect(pickers.querySelectorAll('.picker').length).toBeGreaterThan(3);
    // happy-dom keeps a customized button as its own tag (docs/lessons.md).
    expect(pickers.querySelector('.picker')).toBeInstanceOf(Picker);
    expect(pickers.querySelectorAll('.date-picker')[0]).toBeInstanceOf(
      DatePicker,
    );
    expect(pickers.querySelector('.time-field')).toBeInstanceOf(TimeField);
  });

  it('shows checkboxes off, on, mixed and disabled', () => {
    const { root } = openGallery();
    const boxes = [
      ...section(
        root,
        'Checkboxes and switches',
      ).querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ];
    expect(
      boxes.map((box) => [box.checked, box.indeterminate, box.disabled]),
    ).toEqual([
      [false, false, false],
      [true, false, false],
      [false, true, false],
      [false, false, true],
      [true, false, true],
    ]);
  });

  it('swatches the colour roles from the live sheet', () => {
    const { root } = openGallery();
    const captions = [
      ...section(root, 'Colour roles').querySelectorAll('figcaption'),
    ].map((caption) => caption.textContent);
    expect(captions).toEqual(
      expect.arrayContaining([
        '--canvas',
        '--accent',
        '--status-done',
        '--label-blue-bg',
        '--chart-1',
      ]),
    );
    const accent = section(root, 'Colour roles').querySelectorAll<HTMLElement>(
      '.gallery-swatch',
    )[captions.indexOf('--accent')]!;
    expect(accent.style.getPropertyValue('--swatch')).toBe('var(--accent)');
  });

  it('jumps to a section without changing the address', () => {
    const { root } = openGallery();
    const before = location.href;
    root
      .querySelector<HTMLAnchorElement>(
        '.gallery-contents a[href="#gallery-menus"]',
      )!
      .click();
    expect(document.activeElement?.textContent).toBe('Menus and popovers');
    expect(location.href).toBe(before);
  });

  it('opens the modal dialog, then gives focus back on Escape', () => {
    const { root } = openGallery();
    const opener = [...root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Open dialog',
    )!;
    opener.click();
    const backdrop = opener.nextElementSibling as HTMLElement;
    expect(backdrop.hidden).toBe(false);
    expect(document.activeElement?.textContent).toBe('Close');
    backdrop.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(backdrop.hidden).toBe(true);
    expect(document.activeElement).toBe(opener);
    expect(root.inert).toBe(false);
  });

  it('opens the shared event details on the sample event', async () => {
    const { root } = openGallery();
    const open = root.querySelector<HTMLButtonElement>('.gallery-event')!;
    open.click();
    const dialog = root.querySelector<HTMLElement>('.event-details-backdrop')!;
    expect(dialog.hidden).toBe(false);
    expect(dialog.querySelector('.dialog-title')?.textContent).toBe(
      'Design review',
    );
    // The description comes from the stand-in for the host.
    await expect
      .poll(
        () => dialog.querySelector('.event-details-description')?.textContent,
      )
      .toContain('Walk through the gallery');
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(dialog.hidden).toBe(true);
  });

  it('says which theme, accent and contrast it shows, and follows changes', async () => {
    const { root, view, api } = openGallery();
    const line = root.querySelector('.gallery-theme')!;
    await expect
      .poll(() => line.textContent)
      .toBe('Light theme · Monochrome accent · Standard contrast');
    api.sendAppearance({
      accent: 'indigo',
      contrast: 'high',
      pageFont: 'sans',
      pageFamily: '',
    });
    api.sendTheme('dark');
    expect(line.textContent).toBe('Dark theme · Indigo accent · High contrast');
    view.hide();
    expect(api.listeners()).toBe(0);
  });

  it('keeps an event over an older answer to its first question', async () => {
    const root = document.createElement('section');
    document.body.append(root);
    const api = fakeThemeApi();
    let answer!: (theme: ThemeSource) => void;
    api.getTheme.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    void createGalleryView({ root, api, openAppearance: vi.fn() }).show();
    api.sendTheme('dark');
    answer('light');
    const line = root.querySelector('.gallery-theme')!;
    await expect.poll(() => line.textContent).toContain('Dark theme');
  });

  it('links to Settings › Appearance', () => {
    const { root, openAppearance } = openGallery();
    [...root.querySelectorAll('button')]
      .find((b) => b.textContent === 'Appearance settings')!
      .click();
    expect(openAppearance).toHaveBeenCalledOnce();
  });

  it('closes its open dialogs when it hides, giving the window back', () => {
    const { root, view } = openGallery();
    const opener = [...root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Open dialog',
    )!;
    opener.click();
    root.querySelector<HTMLButtonElement>('.gallery-event')!.click();
    view.hide();
    for (const backdrop of root.querySelectorAll<HTMLElement>(
      '.dialog-backdrop',
    )) {
      expect(backdrop.hidden).toBe(true);
    }
    expect(
      [...document.querySelectorAll<HTMLElement>('[inert]')].filter(
        (e) => !e.closest('.gallery-static'),
      ),
    ).toEqual([]);
  });

  it('closes the modal on a click beside it', () => {
    const { root } = openGallery();
    const opener = [...root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Open dialog',
    )!;
    opener.click();
    const backdrop = opener.nextElementSibling as HTMLElement;
    backdrop.click();
    expect(backdrop.hidden).toBe(true);
  });

  it('shows task rows and board cards open, selected and done', () => {
    const { root } = openGallery();
    const rows = section(root, 'Rows and cards');
    expect(
      [...rows.querySelectorAll<HTMLElement>('.task-status')].map(
        (s) => s.dataset.status,
      ),
    ).toEqual(['todo', 'doing', 'done']);
    expect(rows.querySelectorAll('.task[data-selected="true"]')).toHaveLength(
      1,
    );
    expect(
      rows.querySelectorAll('.task-card[data-selected="true"]'),
    ).toHaveLength(1);
    expect(
      rows.querySelector<HTMLButtonElement>(
        '.task-status[data-status="done"] .task-status-mark',
      )!.value,
    ).toBe('done');
    // Each row sits under its status group's band.
    expect(
      [...rows.querySelectorAll('.task-status > .task-group-head')].map(
        (h) => h.textContent,
      ),
    ).toEqual(['To do 1', 'Doing 1', 'Done 1']);
  });

  it('shows mail rows current and unread, and runs under a group band', () => {
    const { root } = openGallery();
    const rows = section(root, 'Rows and cards');
    const mail = [...rows.querySelectorAll<HTMLElement>('.mail-item')];
    expect(mail.map((m) => m.getAttribute('aria-current'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(mail.map((m) => m.dataset.seen)).toEqual(['true', 'false', 'true']);
    expect(rows.querySelector('.runs-group + .runs-list')).not.toBeNull();
  });

  it('keeps the menu drawn open out of the keys', () => {
    const { root } = openGallery();
    const drawn = root.querySelector<HTMLElement>('.menu.gallery-static')!;
    expect(drawn.inert).toBe(true);
    expect(drawn.getAttribute('aria-hidden')).toBe('true');
  });
});
