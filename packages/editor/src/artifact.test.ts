// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtifactEmbed, refreshArtifactEmbeds } from './artifact.ts';
import { frameHeight, type ArtifactInfo } from './artifact-frame.ts';

const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';
let editor: Editor | undefined;

afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function embedIn(options: {
  artifact: (id: string) => ArtifactInfo | undefined;
  ready?: () => boolean;
  setNetwork?: (id: string, network: boolean) => void;
}): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [
      StarterKit,
      ArtifactEmbed.configure({
        artifact: options.artifact,
        ready: options.ready ?? (() => true),
        setNetwork: options.setNetwork,
      }),
    ],
    content: {
      type: 'doc',
      content: [
        {
          type: 'artifactEmbed',
          attrs: { artifactId: ID, title: 'Old title' },
        },
      ],
    },
  });
  return element.querySelector<HTMLElement>('.artifact-embed')!;
}

const info = (fields: Partial<ArtifactInfo> = {}): ArtifactInfo => ({
  title: 'Damage calculator',
  network: false,
  updatedAt: '2026-12-10T09:00:00.000Z',
  ...fields,
});

describe('ArtifactEmbed', () => {
  it('runs the artifact in a view of its own, in the offline session', () => {
    const embed = embedIn({ artifact: () => info() });
    const view = embed.querySelector('webview')!;
    expect(view.getAttribute('partition')).toBe('artifacts');
    expect(view.getAttribute('src')).toBe(
      `ariadne-artifact://artifact/${ID}?r=2026-12-10T09%3A00%3A00.000Z`,
    );
    expect(view.getAttribute('aria-label')).toBe('Damage calculator, artifact');
    expect(embed.querySelector('.artifact-state')?.textContent).toBe('Offline');
  });

  it('keeps the same view and page through a redraw, and loads a changed artifact again', () => {
    let current = info();
    const embed = embedIn({ artifact: () => current });
    const view = embed.querySelector('webview')!;
    const set = vi.spyOn(view, 'setAttribute');
    refreshArtifactEmbeds(editor!);
    expect(set).not.toHaveBeenCalledWith('src', expect.anything());
    current = info({ updatedAt: '2026-12-10T09:00:01.000Z' });
    refreshArtifactEmbeds(editor!);
    expect(embed.querySelector('webview')).toBe(view);
    expect(set).toHaveBeenCalledWith(
      'src',
      expect.stringContaining('09%3A00%3A01'),
    );
  });

  it('starts a new view in the web session once the web is allowed', () => {
    let current = info();
    const embed = embedIn({ artifact: () => current });
    const offline = embed.querySelector('webview')!;
    current = info({ network: true, updatedAt: '2026-12-10T09:00:01.000Z' });
    refreshArtifactEmbeds(editor!);
    const views = embed.querySelectorAll('webview');
    expect(views).toHaveLength(1);
    expect(views[0]).not.toBe(offline);
    expect(views[0]?.getAttribute('partition')).toBe('artifacts-web');
    expect(views[0]?.getAttribute('src')).toContain(ID);
    expect(embed.querySelector('.artifact-state')?.textContent).toBe(
      'Can reach the web',
    );
  });

  it('lets the user allow the web, and block it again', () => {
    let current = info();
    const setNetwork = vi.fn();
    const embed = embedIn({ artifact: () => current, setNetwork });
    const button = embed.querySelector<HTMLButtonElement>(
      '.artifact-head button',
    )!;
    expect(button.textContent).toBe('Allow web');
    button.click();
    expect(setNetwork).toHaveBeenLastCalledWith(ID, true);
    current = info({ network: true, updatedAt: '2026-12-10T09:00:01.000Z' });
    refreshArtifactEmbeds(editor!);
    expect(button.textContent).toBe('Block web');
    button.click();
    expect(setNetwork).toHaveBeenLastCalledWith(ID, false);
  });

  it('says a deleted artifact is gone, but not before artifacts load', () => {
    let ready = false;
    const embed = embedIn({ artifact: () => undefined, ready: () => ready });
    expect(embed.classList.contains('missing')).toBe(false);
    expect(embed.querySelector('.artifact-note')?.textContent).toBe('Loading…');
    expect(embed.querySelector('.artifact-title')?.textContent).toBe(
      'Old title',
    );
    ready = true;
    refreshArtifactEmbeds(editor!);
    expect(embed.classList.contains('missing')).toBe(true);
    expect(embed.querySelector('.artifact-note')?.textContent).toBe(
      'This artifact was deleted.',
    );
    expect(embed.querySelector('webview')).toBeNull();
  });

  it('starts the artifact afresh on Reload', () => {
    const embed = embedIn({ artifact: () => info() });
    const frame = embed.querySelector('webview')!;
    const reload = [...embed.querySelectorAll('button')].find(
      (b) => b.textContent === 'Reload',
    )!;
    reload.click();
    const fresh = embed.querySelectorAll('webview');
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).not.toBe(frame);
    expect(fresh[0]?.getAttribute('src')).toContain(ID);
  });

  it('copies as its current title', () => {
    embedIn({ artifact: () => info() });
    expect(editor!.getText()).toBe('[Damage calculator]');
    expect(editor!.getHTML()).toBe(
      `<div class="artifact-embed" data-artifact-embed="${ID}">Damage calculator</div>`,
    );
  });
});

describe('artifact frame heights', () => {
  const report = (channel: string, args: unknown[]) =>
    Object.assign(new Event('ipc-message'), { channel, args });

  it('takes the height its view reports, within limits', () => {
    const embed = embedIn({ artifact: () => info() });
    const view = embed.querySelector<HTMLElement>('webview')!;
    view.dispatchEvent(report('artifact-height', [412.4]));
    expect(view.style.height).toBe('412px');
    view.dispatchEvent(report('artifact-height', [1e9]));
    expect(view.style.height).toBe('1600px');
  });

  it('ignores other messages and heights that are not numbers', () => {
    const embed = embedIn({ artifact: () => info() });
    const view = embed.querySelector<HTMLElement>('webview')!;
    const before = view.style.height;
    view.dispatchEvent(report('other', [500]));
    view.dispatchEvent(report('artifact-height', ['500']));
    view.dispatchEvent(report('artifact-height', [-1]));
    expect(view.style.height).toBe(before);
  });
});

describe('frameHeight', () => {
  it('keeps the height an artifact asks for within limits', () => {
    expect(frameHeight(10)).toBe(80);
    expect(frameHeight(412.4)).toBe(412);
    expect(frameHeight(1e9)).toBe(1600);
  });
});
