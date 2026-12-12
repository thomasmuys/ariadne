// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { removeAfterFade } from './motion.ts';

function menu(): HTMLElement {
  const element = document.createElement('div');
  element.id = 'list';
  element.innerHTML = '<div id="list-0">One</div>';
  document.body.append(element);
  return element;
}

afterEach(() => document.body.replaceChildren());

describe('removeAfterFade', () => {
  it('takes the element out at once when nothing fades', () => {
    const element = menu();
    element.getAnimations = () => [];
    removeAfterFade(element);
    expect(element.isConnected).toBe(false);
  });

  it('hides it, makes it inert and frees its ids at once, then takes it out after the fade', async () => {
    const element = menu();
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    element.getAnimations = () => [{ finished } as unknown as Animation];
    removeAfterFade(element);
    expect(element.isConnected).toBe(true);
    expect(element.hidden && element.inert).toBe(true);
    expect(document.getElementById('list')).toBeNull();
    expect(document.getElementById('list-0')).toBeNull();
    finish();
    await finished;
    await Promise.resolve();
    await Promise.resolve();
    expect(element.isConnected).toBe(false);
  });
});
