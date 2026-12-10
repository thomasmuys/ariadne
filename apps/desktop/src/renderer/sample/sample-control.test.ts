// @vitest-environment happy-dom
import type { HostEvent, SampleContent } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSampleControl } from './sample-control.ts';

const SAMPLE: SampleContent = {
  projectId: '00000000-0000-4000-8000-000000000001',
  startPageId: '00000000-0000-4000-8000-000000000002',
};

/** Lets every pending answer land. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
};

function setup(start: SampleContent | null = null) {
  document.body.innerHTML = '';
  let stored = start;
  const listeners = new Set<(event: HostEvent) => void>();
  const answers: ((value: SampleContent | null) => void)[] = [];
  let holdGets = false;
  const call = vi.fn((method: string, params?: unknown) => {
    switch (method) {
      case 'sample.get':
        if (holdGets) return new Promise((resolve) => answers.push(resolve));
        return Promise.resolve(stored);
      case 'sample.add':
        stored = SAMPLE;
        return Promise.resolve({ ...SAMPLE, params });
      case 'sample.remove':
        stored = null;
        return Promise.resolve({ removed: true });
      default:
        return Promise.reject(new Error(`unexpected ${method}`));
    }
  });
  const openStart = vi.fn();
  const onError = vi.fn();
  const control = createSampleControl({
    api: {
      call,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as never,
    openStart,
    onError,
    now: () => new Date(2026, 11, 1, 9),
  });
  document.body.append(control.element);
  const buttons = () => [...control.element.querySelectorAll('button')];
  const visible = () =>
    buttons()
      .filter((b) => !b.hidden)
      .map((b) => b.textContent);
  const press = (text: string) =>
    buttons()
      .find((b) => b.textContent === text)!
      .click();
  return {
    control,
    call,
    openStart,
    onError,
    visible,
    press,
    set: (value: SampleContent | null) => (stored = value),
    hold: () => (holdGets = true),
    answers,
    emit: (event: HostEvent) => {
      for (const listener of listeners) listener(event);
    },
  };
}

afterEach(() => vi.useRealTimers());

describe('the sample content control', () => {
  it('stays hidden until it knows whether the sample is there', async () => {
    const t = setup();
    expect(t.control.element.hidden).toBe(true);
    t.control.refresh();
    await settle();
    expect(t.control.element.hidden).toBe(false);
    expect(t.visible()).toEqual(['Explore with sample content']);
  });

  it("adds the sample for the user's own today, with yesterday's note, and opens it", async () => {
    const t = setup();
    t.control.refresh();
    await settle();
    t.press('Explore with sample content');
    await settle();
    expect(t.call).toHaveBeenCalledWith('sample.add', {
      today: '2026-12-01',
      dailyNote: { date: '2026-11-30', title: expect.any(String) as unknown },
    });
    expect(t.openStart).toHaveBeenCalledWith(SAMPLE.startPageId);
    expect(t.visible()).toEqual([
      'Open sample content',
      'Remove sample content',
    ]);
  });

  it('removes the sample only on a second press, and keeps the keyboard', async () => {
    const t = setup(SAMPLE);
    t.control.refresh();
    await settle();
    const remove =
      t.control.element.querySelector<HTMLButtonElement>('.sample-remove')!;
    remove.focus();
    remove.click();
    await settle();
    expect(t.call).not.toHaveBeenCalledWith('sample.remove');
    expect(remove.textContent).toBe('Confirm remove');
    remove.click();
    await settle();
    expect(t.call).toHaveBeenCalledWith('sample.remove');
    expect(t.visible()).toEqual(['Explore with sample content']);
    expect(document.activeElement?.textContent).toBe(
      'Explore with sample content',
    );
  });

  it('follows another window adding or removing it', async () => {
    const t = setup();
    t.control.refresh();
    await settle();
    t.set(SAMPLE);
    t.emit({ type: 'event', event: 'sample.changed', data: {} });
    await settle();
    expect(t.control.content).toEqual(SAMPLE);
  });

  it('keeps its own change over an older answer that lands after it', async () => {
    const t = setup();
    t.control.refresh();
    await settle();
    t.hold();
    t.control.refresh();
    t.press('Explore with sample content');
    await settle();
    t.answers[0]!(null);
    await settle();
    expect(t.control.content).toEqual(
      expect.objectContaining({ startPageId: SAMPLE.startPageId }),
    );
  });

  it('says when adding fails and asks again', async () => {
    const t = setup();
    t.control.refresh();
    await settle();
    t.call.mockImplementationOnce(() => Promise.reject(new Error('host gone')));
    t.press('Explore with sample content');
    await settle();
    expect(t.onError).toHaveBeenCalled();
    expect(t.openStart).not.toHaveBeenCalled();
    expect(t.visible()).toEqual(['Explore with sample content']);
  });

  it('frees its buttons when adding fails and the host cannot say why', async () => {
    const t = setup();
    t.control.refresh();
    await settle();
    t.call.mockImplementation(() => Promise.reject(new Error('host gone')));
    t.press('Explore with sample content');
    await settle();
    const main = t.control.element.querySelector('button')!;
    expect(main.hasAttribute('aria-disabled')).toBe(false);
    expect(t.control.element.textContent).not.toContain('Adding');
    // The guide's steps go on without knowing the sample's project.
    expect(t.control.projectId()).toBeNull();
  });

  it('knows the project only once the host answered', async () => {
    const t = setup(SAMPLE);
    expect(t.control.projectId()).toBeUndefined();
    t.control.refresh();
    await settle();
    expect(t.control.projectId()).toBe(SAMPLE.projectId);
  });
});
