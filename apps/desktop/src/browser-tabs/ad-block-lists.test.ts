import { describe, expect, it } from 'vitest';
import {
  buildEngine,
  downloadLists,
  fetchCapped,
  LIST_URLS,
  MAX_FILTER_LENGTH,
  readEngine,
  RESOURCES_URL,
} from './ad-block-lists.ts';
import { matchRequest } from './ad-block-match.ts';

/** A response that sends `chunks` one after another. */
function streamed(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[sent++];
      if (chunk === undefined) controller.close();
      else controller.enqueue(encoder.encode(chunk));
    },
  });
  return new Response(body, { status });
}

describe('fetchCapped', () => {
  it('reads the whole text', async () => {
    const text = await fetchCapped(
      () => Promise.resolve(streamed(['||ads', '.example^\n'])),
      'https://lists.example/a.txt',
      100,
    );
    expect(text).toBe('||ads.example^\n');
  });

  it('gives up on an answer longer than the cap without reading it all', async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new TextEncoder().encode('x'.repeat(1000)));
      },
    });
    await expect(
      fetchCapped(
        () => Promise.resolve(new Response(endless)),
        'https://lists.example/endless',
        5000,
      ),
    ).rejects.toThrow('longer than a filter list can be');
    expect(pulled).toBeLessThan(10);
  });

  it('fails on an error status', async () => {
    await expect(
      fetchCapped(
        () => Promise.resolve(streamed([], 404)),
        'https://lists.example/gone',
        100,
      ),
    ).rejects.toThrow('answered 404');
  });
});

describe('downloadLists', () => {
  it('reads every list and the resources', async () => {
    const asked: string[] = [];
    const texts = await downloadLists((url) => {
      asked.push(url);
      return Promise.resolve(streamed([url === RESOURCES_URL ? '{}' : '!x']));
    });
    expect(asked).toEqual([RESOURCES_URL, ...LIST_URLS]);
    expect(texts.resources).toBe('{}');
    expect(texts.lists).toHaveLength(LIST_URLS.length);
  });

  it('fails when one list fails, and stops the others', async () => {
    const signals: AbortSignal[] = [];
    await expect(
      downloadLists((url, { signal }) => {
        signals.push(signal);
        if (url === LIST_URLS[1]) return Promise.resolve(streamed([], 500));
        return new Promise(() => undefined);
      }),
    ).rejects.toThrow('answered 500');
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});

describe('buildEngine', () => {
  it('makes an engine that reads back from its bytes', () => {
    const bytes = buildEngine({ lists: ['||ads.example^'], resources: '' });
    const engine = readEngine(bytes);
    expect(engine).toBeDefined();
    const verdict = matchRequest(engine!, {
      id: 1,
      url: 'https://ads.example/x.js',
      resourceType: 'script',
      sourceUrl: 'https://news.example/',
    });
    expect(verdict).toEqual({ cancel: true });
  });

  it('leaves out lines longer than a filter can be', () => {
    const long = `||${'a'.repeat(MAX_FILTER_LENGTH)}.example^`;
    const engine = readEngine(
      buildEngine({ lists: [`${long}\n||ads.example^`], resources: '' }),
    )!;
    const verdict = matchRequest(engine, {
      id: 1,
      url: `https://${'a'.repeat(MAX_FILTER_LENGTH)}.example/`,
      resourceType: 'script',
      sourceUrl: 'https://news.example/',
    });
    expect(verdict).toEqual({});
  });

  it('reads nothing from bytes that are not an engine', () => {
    expect(readEngine(new Uint8Array([1, 2, 3]))).toBeUndefined();
  });
});
