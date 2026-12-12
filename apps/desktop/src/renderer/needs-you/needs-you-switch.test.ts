// @vitest-environment happy-dom
import type { HostEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { HostConnectionState } from '../../host-client.ts';
import type { Shell } from '../shell.ts';
import { needsYouView } from './needs-you-switch.ts';

const CONNECTED = {
  status: 'connected',
  health: {
    status: 'ok',
    protocolVersion: 1,
    hostVersion: '0.0.0',
    startedAt: '2026-12-10T08:00:00.000Z',
  },
} satisfies HostConnectionState;

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('the Needs you rail button', () => {
  it('sits under Home with the count every window shares', async () => {
    document.body.innerHTML =
      '<div class="rail-top"><button id="open-home"></button><button id="all-projects"></button></div>';
    let hostEvent: (event: HostEvent) => void = () => undefined;
    const api = {
      call: () => Promise.resolve({ count: 3 }),
      getHostState: () => Promise.resolve(CONNECTED),
      onHostState: () => () => undefined,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        hostEvent = listener;
        return () => undefined;
      },
    };
    const button = needsYouView.row!({ api } as unknown as Shell);
    expect(
      [...document.querySelectorAll('.rail-top > button')].map((b) => b.id),
    ).toEqual(['open-home', 'open-needs-you', 'all-projects']);
    expect(button.getAttribute('aria-label')).toBe('Needs you');
    expect(button.title).toBe('Needs you (Ctrl Shift U)');
    await settle();
    const badge = button.querySelector<HTMLElement>('.rail-badge')!;
    expect(badge.textContent).toBe('3');
    expect(button.getAttribute('aria-description')).toBe('3 things need you');
    hostEvent({
      type: 'event',
      event: 'needsYou.changed',
      data: { count: 0, byProject: {} },
    });
    expect(badge.hidden).toBe(true);
    expect(button.hasAttribute('aria-description')).toBe(false);
  });
});
