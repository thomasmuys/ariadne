import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { describeHostState } from './describe-state.ts';

declare global {
  interface Window {
    ariadne: AriadneBridge;
  }
}

const status = document.querySelector<HTMLElement>('#host-status');

function show(state: HostConnectionState): void {
  if (!status) return;
  const { label, tone } = describeHostState(state);
  status.textContent = label;
  status.dataset.tone = tone;
}

window.ariadne.onHostState(show);
void window.ariadne.getHostState().then(show);
