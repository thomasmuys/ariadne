// @vitest-environment happy-dom
import type { ArtifactSummary, HostEvent } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createArtifacts } from './artifacts.ts';

afterEach(() => document.body.replaceChildren());

const CALC: ArtifactSummary = {
  id: '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10',
  title: 'Damage calculator',
  network: false,
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
};

function setUp() {
  const listeners = new Set<(event: HostEvent) => void>();
  const call = vi.fn(async (method: string, params?: { title?: string }) => {
    if (method === 'artifacts.list') return [CALC];
    if (method === 'artifacts.rename')
      return {
        ...CALC,
        title: params?.title,
        updatedAt: '2026-12-10T09:00:01.000Z',
      };
    return { deleted: true };
  });
  const artifacts = createArtifacts({
    api: {
      call: call as never,
      onHostEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    editors: () => [],
    run: (work) => void work,
    onError: (error) => {
      throw error;
    },
  });
  artifacts.setConnected(true);
  return { artifacts, call };
}

const browser = () => document.querySelector<HTMLElement>('.artifact-browser')!;

describe('artifacts in the main window', () => {
  it('picks an artifact to embed from the loaded list', async () => {
    const { artifacts } = setUp();
    await vi.waitFor(() =>
      expect(artifacts.editorOptions.artifactsReady()).toBe(true),
    );
    const chosen = artifacts.editorOptions.chooseArtifact();
    browser()
      .querySelector<HTMLButtonElement>('.artifact-browser-pick')!
      .click();
    await expect(chosen).resolves.toEqual({
      id: CALC.id,
      title: 'Damage calculator',
    });
  });

  it('renames and deletes through the host, and embeds follow', async () => {
    const { artifacts, call } = setUp();
    await vi.waitFor(() =>
      expect(artifacts.editorOptions.artifactsReady()).toBe(true),
    );
    artifacts.browse();
    const name = browser().querySelector<HTMLInputElement>(
      'input.artifact-browser-name',
    )!;
    name.value = 'Damage table';
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() =>
      expect(artifacts.editorOptions.artifact(CALC.id)?.title).toBe(
        'Damage table',
      ),
    );
    expect(call).toHaveBeenCalledWith('artifacts.rename', {
      id: CALC.id,
      title: 'Damage table',
    });
    const remove = browser().querySelector<HTMLButtonElement>(
      'button[aria-label="Delete Damage table"]',
    )!;
    remove.click();
    remove.click();
    await vi.waitFor(() =>
      expect(artifacts.editorOptions.artifact(CALC.id)).toBeUndefined(),
    );
    expect(call).toHaveBeenCalledWith('artifacts.delete', { id: CALC.id });
    expect(browser().querySelector('.artifact-browser-row')).toBeNull();
  });
});
