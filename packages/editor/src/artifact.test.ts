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
  it('runs the artifact in a frame sandboxed to scripts only', () => {
    const embed = embedIn({ artifact: () => info() });
    const frame = embed.querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('src')).toBe(
      `ariadne-artifact://artifact/${ID}?r=2026-12-10T09%3A00%3A00.000Z`,
    );
    expect(frame.title).toBe('Damage calculator, artifact');
    expect(embed.querySelector('.artifact-state')?.textContent).toBe('Offline');
  });

  it('keeps the same frame and page through a redraw, and loads a changed artifact again', () => {
    let current = info();
    const embed = embedIn({ artifact: () => current });
    const frame = embed.querySelector('iframe')!;
    const setSrc = vi.spyOn(frame, 'src', 'set');
    refreshArtifactEmbeds(editor!);
    expect(setSrc).not.toHaveBeenCalled();
    current = info({ network: true, updatedAt: '2026-12-10T09:00:01.000Z' });
    refreshArtifactEmbeds(editor!);
    expect(embed.querySelector('iframe')).toBe(frame);
    expect(setSrc).toHaveBeenCalledTimes(1);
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
    expect(embed.querySelector('iframe')).toBeNull();
  });

  it('starts the artifact afresh on Reload', () => {
    const embed = embedIn({ artifact: () => info() });
    const frame = embed.querySelector('iframe')!;
    const reload = [...embed.querySelectorAll('button')].find(
      (b) => b.textContent === 'Reload',
    )!;
    reload.click();
    const fresh = embed.querySelectorAll('iframe');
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
  it('ignores heights from windows that are not its frame', () => {
    const embed = embedIn({ artifact: () => info() });
    const frame = embed.querySelector('iframe')!;
    const before = frame.style.height;
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { ariadneArtifactHeight: 500 },
        source: window,
      }),
    );
    expect(frame.style.height).toBe(before);
  });
});

describe('frameHeight', () => {
  it('keeps the height an artifact asks for within limits', () => {
    expect(frameHeight(10)).toBe(80);
    expect(frameHeight(412.4)).toBe(412);
    expect(frameHeight(1e9)).toBe(1600);
  });
});
