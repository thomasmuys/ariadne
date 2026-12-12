// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../../host-client.ts';
import type { ResourceUse } from '../../resources/channels.ts';
import {
  createAppStatus,
  HOVER_CLOSE_MS,
  HOVER_OPEN_MS,
  START_GRACE_MS,
} from './app-status.ts';

const connected: HostConnectionState = {
  status: 'connected',
  health: {
    status: 'ok',
    protocolVersion: 1,
    hostVersion: '0.1.5',
    startedAt: '2026-12-11T08:00:00Z',
  },
};

const use: ResourceUse = {
  lines: [{ id: 'windows', memoryMb: 1228.8, cpuPercent: 4.2 }],
  memoryMb: 1228.8,
  cpuPercent: 4.2,
  host: 'connected',
};

function setUp() {
  document.body.innerHTML = `
    <button id="app-status" type="button"></button>
    <div id="app-status-panel" hidden></div>
    <button id="elsewhere" type="button">Tasks</button>`;
  const button = document.querySelector<HTMLButtonElement>('#app-status')!;
  const panel = document.querySelector<HTMLElement>('#app-status-panel')!;
  const opened: string[] = [];
  const readResources = vi.fn(() => Promise.resolve(use));
  const status = createAppStatus({
    button,
    panel,
    openSettings: (id) => opened.push(id),
    readResources,
  });
  const text = (selector: string) =>
    panel.querySelector(selector)?.textContent ?? '';
  return { button, panel, status, opened, text, readResources };
}

const hover = (target: HTMLElement, type: 'pointerenter' | 'pointerleave') =>
  target.dispatchEvent(new PointerEvent(type));

describe('app status', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays quiet while connected and names the status', () => {
    const { button, status, text } = setUp();
    status.showHostState(connected);
    expect(button.dataset.tone).toBeUndefined();
    expect(button.getAttribute('aria-label')).toBe('Status: Connected');
    expect(button.getAttribute('aria-description')).toBe('Host 0.1.5');
    expect(text('.app-status-word')).toBe('Connected');
    expect(text('.app-status-detail')).toBe('Host 0.1.5');
  });

  it('marks the icon while the host is away or agent access is off', () => {
    const { button, status } = setUp();
    status.showHostState({
      status: 'reconnecting',
      attempt: 2,
      retryInMs: 1000,
    });
    expect(button.dataset.tone).toBe('pending');
    status.showHostState({
      status: 'connected',
      health: {
        ...connected.health,
        agentAccess: { status: 'off', reason: 'port 47701 is in use' },
      },
    });
    expect(button.dataset.tone).toBe('pending');
    expect(button.getAttribute('aria-label')).toBe('Status: Agent access off');
    status.showHostState({ status: 'stopped' });
    expect(button.dataset.tone).toBe('off');
    status.showHostState(connected);
    expect(button.dataset.tone).toBeUndefined();
  });

  it('marks Starting only once it lasts', () => {
    const { button, status } = setUp();
    status.showHostState({ status: 'connecting' });
    expect(button.dataset.tone).toBeUndefined();
    vi.advanceTimersByTime(START_GRACE_MS);
    expect(button.dataset.tone).toBe('pending');

    status.showHostState(connected);
    status.showHostState({ status: 'connecting' });
    status.showHostState(connected);
    vi.advanceTimersByTime(START_GRACE_MS);
    expect(button.dataset.tone).toBeUndefined();
  });

  it('opens on hover without taking the keyboard, and closes after the pointer leaves', () => {
    const { button, panel } = setUp();
    const elsewhere = document.querySelector<HTMLElement>('#elsewhere')!;
    elsewhere.focus();
    hover(button, 'pointerenter');
    expect(panel.hidden).toBe(true);
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(elsewhere);

    // Moving from the icon onto the panel keeps it open.
    hover(button, 'pointerleave');
    hover(panel, 'pointerenter');
    vi.advanceTimersByTime(HOVER_CLOSE_MS);
    expect(panel.hidden).toBe(false);
    hover(panel, 'pointerleave');
    vi.advanceTimersByTime(HOVER_CLOSE_MS);
    expect(panel.hidden).toBe(true);
  });

  it('stays open while the keyboard is inside a panel the pointer opened', () => {
    const { button, panel } = setUp();
    hover(button, 'pointerenter');
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    panel.querySelector<HTMLButtonElement>('button')!.focus();
    hover(button, 'pointerleave');
    vi.advanceTimersByTime(HOVER_CLOSE_MS);
    expect(panel.hidden).toBe(false);
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  it('shows on keyboard focus, and goes when the keyboard moves on', () => {
    const { button, panel } = setUp();
    button.focus();
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(button);
    document.querySelector<HTMLElement>('#elsewhere')!.focus();
    expect(panel.hidden).toBe(true);
  });

  it('does not open for a pointer that only passes by', () => {
    const { button, panel } = setUp();
    hover(button, 'pointerenter');
    hover(button, 'pointerleave');
    vi.advanceTimersByTime(HOVER_OPEN_MS + HOVER_CLOSE_MS);
    expect(panel.hidden).toBe(true);
  });

  it('keeps a panel the pointer opened when the icon is pressed', () => {
    const { button, panel } = setUp();
    hover(button, 'pointerenter');
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    button.click();
    expect(panel.hidden).toBe(false);
    expect(panel.contains(document.activeElement)).toBe(true);
    hover(button, 'pointerleave');
    vi.advanceTimersByTime(HOVER_CLOSE_MS);
    expect(panel.hidden).toBe(false);
    button.click();
    expect(panel.hidden).toBe(true);
  });

  it('opens from the keyboard and closes on Escape, back on the icon', () => {
    const { button, panel } = setUp();
    button.focus();
    button.click();
    expect(panel.hidden).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const inside = document.activeElement as HTMLElement;
    expect(panel.contains(inside)).toBe(true);
    inside.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('lists what in Settings needs the user and opens its section', () => {
    const { button, panel, status, opened, text } = setUp();
    expect(panel.querySelector('section')?.hidden).toBe(true);
    status.showNeeds([
      { id: 'backups', label: 'Backups', reason: 'The last backup failed.' },
    ]);
    expect(panel.querySelector('section')?.hidden).toBe(false);
    expect(text('.app-status-need-label')).toBe('Backups');
    expect(text('.app-status-need-reason')).toBe('The last backup failed.');
    button.click();
    panel.querySelector<HTMLButtonElement>('[data-need="backups"]')!.click();
    expect(opened).toEqual(['backups']);
    expect(panel.hidden).toBe(true);
  });

  it('shows memory and CPU while open, read every 2 seconds, and opens their table', async () => {
    const { button, panel, opened, readResources } = setUp();
    expect(readResources).not.toHaveBeenCalled();
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    const usage = panel.querySelector<HTMLButtonElement>('.app-status-usage')!;
    expect(usage.textContent).toBe('Memory 1.2 GB · CPU 4%');
    await vi.advanceTimersByTimeAsync(2000);
    expect(readResources).toHaveBeenCalledTimes(2);
    // Closed: nothing more is read.
    button.click();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(readResources).toHaveBeenCalledTimes(2);
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    usage.click();
    expect(opened).toEqual(['diagnostics#diagnostics-resources']);
    expect(panel.hidden).toBe(true);
  });

  it('stops reading however the panel closes: Escape or a press elsewhere', async () => {
    const { button, panel, readResources } = setUp();
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    panel.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(panel.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(readResources).toHaveBeenCalledTimes(1);
    button.click();
    await vi.advanceTimersByTimeAsync(0);
    document
      .querySelector('#elsewhere')!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(panel.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(readResources).toHaveBeenCalledTimes(2);
  });

  it('opens Settings › Updates for the details', () => {
    const { button, panel, opened } = setUp();
    button.click();
    panel.querySelector<HTMLButtonElement>('.app-status-details')!.click();
    expect(opened).toEqual(['about']);
  });

  it('keeps the keyboard on its row when the list redraws, and on Updates once the row is gone', () => {
    const { button, panel, status } = setUp();
    const backups = {
      id: 'backups',
      label: 'Backups',
      reason: 'The last backup failed.',
    };
    const update = {
      id: 'about',
      label: 'Updates',
      reason: 'An update is ready.',
    };
    status.showNeeds([backups]);
    button.click();
    panel.querySelector<HTMLButtonElement>('[data-need="backups"]')!.focus();
    status.showNeeds([update, backups]);
    expect((document.activeElement as HTMLElement).dataset.need).toBe(
      'backups',
    );
    status.showNeeds([update]);
    expect(document.activeElement?.className).toContain('app-status-details');
    expect(panel.hidden).toBe(false);
  });
});
