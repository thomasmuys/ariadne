// @vitest-environment happy-dom
import type { ArtifactInfo } from '@ariadne/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createArtifactDialog } from './artifact-dialog.ts';

const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';

afterEach(() => document.body.replaceChildren());

function setUp(artifact: () => ArtifactInfo | undefined) {
  const setNetwork = vi.fn();
  const dialog = createArtifactDialog({ artifact, setNetwork });
  const opener = document.createElement('a');
  opener.href = '#';
  document.body.append(opener, dialog.element);
  opener.focus();
  return { dialog, opener, setNetwork };
}

const info: ArtifactInfo = {
  title: 'Damage calculator',
  network: false,
  updatedAt: '2026-12-10T09:00:00.000Z',
};

describe('artifact dialog', () => {
  it('runs the artifact, lets the user allow the web, and stops it on close', () => {
    const { dialog, opener, setNetwork } = setUp(() => info);
    dialog.show(ID);
    const frame = dialog.element.querySelector('webview')!;
    expect(dialog.element.hidden).toBe(false);
    expect(frame.getAttribute('src')).toContain(ID);
    expect(opener.inert).toBe(true);
    dialog.element
      .querySelector<HTMLButtonElement>('.artifact-dialog-head button')!
      .click();
    expect(setNetwork).toHaveBeenCalledWith(ID, true);
    dialog.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(dialog.element.hidden).toBe(true);
    expect(frame.isConnected).toBe(false);
    expect(dialog.element.querySelector('webview')!.hasAttribute('src')).toBe(
      false,
    );
    expect(opener.inert).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('says so when the artifact is deleted while it is open', () => {
    let current: ArtifactInfo | undefined = info;
    const { dialog } = setUp(() => current);
    dialog.show(ID);
    current = undefined;
    dialog.refresh();
    expect(dialog.element.querySelector<HTMLElement>('webview')!.hidden).toBe(
      true,
    );
    expect(
      dialog.element.querySelector<HTMLElement>('.artifact-note')!.hidden,
    ).toBe(false);
  });
});
