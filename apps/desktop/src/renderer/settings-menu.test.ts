// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createSettingsMenu } from './settings-menu.ts';

function setup() {
  document.body.innerHTML = `
    <button id="open-settings" aria-expanded="false">Settings</button>
    <div id="settings" hidden><select id="theme-select"></select><button id="inside">Change</button></div>
    <button id="elsewhere">Tasks</button>`;
  const button = document.querySelector<HTMLButtonElement>('#open-settings')!;
  const panel = document.querySelector<HTMLElement>('#settings')!;
  const menu = createSettingsMenu({ button, panel });
  return { button, panel, menu };
}

const key = (target: HTMLElement, name: string) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
    }),
  );

describe('settings menu', () => {
  it('opens on its button with focus on the first setting', () => {
    const { button, panel } = setup();
    button.click();
    expect(panel.hidden).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.id).toBe('theme-select');
    button.click();
    expect(panel.hidden).toBe(true);
  });

  it('closes on Escape and gives focus back to the button', () => {
    const { button, panel } = setup();
    button.click();
    key(document.querySelector('#theme-select')!, 'Escape');
    expect(panel.hidden).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('closes on Escape from the button too', () => {
    const { button, panel } = setup();
    button.click();
    button.focus();
    key(button, 'Escape');
    expect(panel.hidden).toBe(true);
  });

  it('leaves an Escape a part inside already handled alone', () => {
    const { button, panel } = setup();
    button.click();
    const inside = document.querySelector<HTMLElement>('#inside')!;
    inside.addEventListener('keydown', (event) => event.preventDefault());
    key(inside, 'Escape');
    expect(panel.hidden).toBe(false);
  });

  it('closes on a click elsewhere, not on one inside', () => {
    const { button, panel } = setup();
    button.click();
    const down = (target: Element) =>
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    down(document.querySelector('#inside')!);
    expect(panel.hidden).toBe(false);
    down(document.querySelector('#elsewhere')!);
    expect(panel.hidden).toBe(true);
  });

  it('closes when focus moves on, but not when a part redraws', () => {
    const { button, panel } = setup();
    button.click();
    const select = document.querySelector<HTMLElement>('#theme-select')!;
    select.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: null }),
    );
    expect(panel.hidden).toBe(false);
    select.dispatchEvent(
      new FocusEvent('focusout', {
        bubbles: true,
        relatedTarget: document.querySelector('#elsewhere'),
      }),
    );
    expect(panel.hidden).toBe(true);
  });

  it('marks the button while something inside needs the user', () => {
    const { button, menu } = setup();
    menu.flag('update', 'An update is ready to install.');
    menu.flag('capture', 'Another app holds the quick capture shortcut.');
    expect(button.dataset.attention).toBe('true');
    expect(button.getAttribute('aria-description')).toBe(
      'An update is ready to install. Another app holds the quick capture shortcut.',
    );
    menu.flag('update', undefined);
    menu.flag('capture', undefined);
    expect(button.dataset.attention).toBeUndefined();
    expect(button.hasAttribute('aria-description')).toBe(false);
  });
});
