import type { AssistantPrompt } from '@ariadne/contracts';
import { afterEach, expect, it } from 'vitest';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

let host: RunningHost | undefined;
afterEach(async () => {
  await host?.close();
});

it('keeps prompts in order across windows and refuses stale edits, bad models and ambiguous names', async () => {
  const token = createHostToken();
  host = await startHost({ token, databasePath: ':memory:', port: 0 });
  const app = await connectClient(host.url, token);
  const other = await connectClient(host.url, token);
  const list = async () =>
    result<AssistantPrompt[]>(await other.call('assistantPrompts.list'));
  const change = (params: unknown) =>
    app.call('assistantPrompts.change', params);
  const add = {
    kind: 'add',
    name: 'Review',
    text: 'Check {cursor} for mistakes.',
    ai: { provider: 'codex', model: 'gpt-5.4' },
  };
  expect(await list()).toEqual([]);
  expect(await change(add)).toMatchObject({ result: null });
  const [first] = await list();
  expect(first).toMatchObject({ name: 'Review', text: add.text, ai: add.ai });
  for (const invalid of [
    { name: ' review ' },
    { name: '' },
    { name: 'Bad', ai: { provider: 'other' } },
    { name: 'Bad', text: ' ' },
    { name: 'Bad', text: '{cursor}' },
    { name: 'Bad', text: 'Ask {cursor} {cursor}' },
  ])
    expect(await change({ ...add, ...invalid })).toHaveProperty('error');
  await other.call('assistantPrompts.change', {
    ...add,
    name: 'Outline',
    ai: null,
  });
  await change({ ...first, kind: 'move', step: 1 });
  expect((await list()).map((p) => p.name)).toEqual(['Outline', 'Review']);
  await change({
    ...first,
    kind: 'edit',
    name: 'Check',
    text: 'Check this',
    ai: null,
  });
  expect(await change({ ...first, kind: 'delete' })).toHaveProperty('error');
  const edited = (await list())[1]!;
  expect(edited).toMatchObject({ name: 'Check', text: 'Check this', ai: null });
  await change({ ...edited, kind: 'delete' });
  const remaining = await list();
  expect(remaining.map((p) => p.name)).toEqual(['Outline']);
  for (const client of [app, other]) {
    const events = client.events.filter(
      (e) => e.event === 'assistantPrompts.changed',
    );
    expect(events).toHaveLength(5);
    expect(events.at(-1)?.data).toEqual(remaining);
    client.socket.close();
  }
});
