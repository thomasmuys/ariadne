import { parentPort } from 'node:worker_threads';
import { buildEngine, type ListTexts } from './ad-block-lists.ts';

/*
 * Parses the filter lists apart from main, which would otherwise stop for
 * about half a second, and sends the engine back as bytes. Bundled on its
 * own next to main (`build.mjs`); one worker builds one engine.
 */
parentPort?.once('message', (texts: ListTexts) => {
  const bytes = buildEngine(texts);
  parentPort?.postMessage(bytes, [bytes.buffer as ArrayBuffer]);
});
