// @vitest-environment happy-dom
// Its own file: each window's history listens on the document for keys.
import { expect, it } from 'vitest';
import type { HistoryStep } from '../../app-history/channels.ts';
import { settle, setUp } from './app-history-test-setup.ts';

it('steps with Alt+Left and Alt+Right, unless something took the key', async () => {
  const t = setUp();
  t.shell.showView('chat');
  await settle();
  t.shell.showView('runs');
  await settle();
  const mac = navigator.platform.startsWith('Mac');
  const press = (step: HistoryStep, taken = false) => {
    const key = mac
      ? { key: step === 'back' ? '[' : ']', metaKey: true }
      : { key: step === 'back' ? 'ArrowLeft' : 'ArrowRight', altKey: true };
    const event = new KeyboardEvent('keydown', {
      ...key,
      bubbles: true,
      cancelable: true,
    });
    if (taken) event.preventDefault();
    document.body.dispatchEvent(event);
    return settle();
  };
  await press('back', true);
  expect(t.where()).toBe('runs');
  await press('back');
  expect(t.where()).toBe('chat');
  await press('forward');
  expect(t.where()).toBe('runs');
});
