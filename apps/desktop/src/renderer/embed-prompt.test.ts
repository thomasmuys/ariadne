// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createEmbedPrompt } from './embed-prompt.ts';

afterEach(() => document.body.replaceChildren());

function setup() {
  const form = document.createElement('form');
  document.body.append(form);
  const prompt = createEmbedPrompt(form);
  const input = form.querySelector('input')!;
  const submit = () =>
    form.dispatchEvent(new Event('submit', { cancelable: true }));
  return { form, prompt, input, submit };
}

describe('embed prompt', () => {
  it('resolves to the typed link on Enter', async () => {
    const { form, prompt, input, submit } = setup();
    const answer = prompt.ask({ left: 10, top: 0, bottom: 20 });
    expect(form.hidden).toBe(false);
    expect(document.activeElement).toBe(input);
    input.value = ' https://youtu.be/dQw4w9WgXcQ ';
    submit();
    await expect(answer).resolves.toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(form.hidden).toBe(true);
  });

  it('stays open and says why for text that is not a link', async () => {
    const { form, prompt, input, submit } = setup();
    const answer = prompt.ask({ left: 0, top: 0, bottom: 0 });
    input.value = 'not a link';
    submit();
    expect(form.hidden).toBe(false);
    expect(form.dataset.invalid).toBe('true');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(form.textContent).toContain('not a web link');
    const message = document.getElementById(
      input.getAttribute('aria-describedby') ?? '',
    );
    expect(message?.textContent).toContain('not a web link');
    input.value = 'https://example.com';
    input.dispatchEvent(new Event('input'));
    expect(form.dataset.invalid).toBeUndefined();
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    submit();
    await expect(answer).resolves.toBe('https://example.com');
  });

  it('resolves to undefined on Escape or when asked again', async () => {
    const { prompt, input } = setup();
    const first = prompt.ask({ left: 0, top: 0, bottom: 0 });
    const second = prompt.ask({ left: 0, top: 0, bottom: 0 });
    await expect(first).resolves.toBeUndefined();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
    );
    await expect(second).resolves.toBeUndefined();
  });

  it('says what it asks for: an embed, or a live web page', async () => {
    const { form, prompt, input, submit } = setup();
    const web = prompt.ask({ left: 0, top: 0, bottom: 0 }, 'web');
    expect(form.getAttribute('aria-label')).toBe('Show a live web page');
    expect(input.placeholder).toBe("Paste the web page's address");
    input.value = 'https://thomas.itch.io/labyrinth';
    submit();
    await expect(web).resolves.toBe('https://thomas.itch.io/labyrinth');
    void prompt.ask({ left: 0, top: 0, bottom: 0 });
    expect(form.getAttribute('aria-label')).toBe('Embed a link');
    expect(input.placeholder).toBe('Paste a YouTube, Vimeo or web link');
    prompt.cancel();
  });

  it('cancels when closed from outside', async () => {
    const { prompt } = setup();
    const answer = prompt.ask({ left: 0, top: 0, bottom: 0 });
    prompt.cancel();
    await expect(answer).resolves.toBeUndefined();
  });
});
