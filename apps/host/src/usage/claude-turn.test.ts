import { describe, expect, it } from 'vitest';
import { ClaudeTurnUsage } from './claude-turn.ts';

const reply = (id: unknown, model: string, input: number, output: number) => ({
  id,
  model,
  usage: { input_tokens: input, output_tokens: output },
});

describe('ClaudeTurnUsage', () => {
  it('counts each reply once at its highest, by model', () => {
    const turn = new ClaudeTurnUsage();
    expect(turn.add(reply('a', 'claude-opus-5-5', 10, 1))).toBe(true);
    expect(turn.add(reply('a', 'claude-opus-5-5', 10, 8))).toBe(true);
    // The same again, or less: nothing new.
    expect(turn.add(reply('a', 'claude-opus-5-5', 10, 8))).toBe(false);
    expect(turn.add(reply('a', 'claude-opus-5-5', 10, 3))).toBe(false);
    turn.add(reply('b', 'claude-opus-5-5', 20, 2));
    turn.add(reply('c', 'claude-haiku-5-5', 5, 5));
    expect(
      turn
        .reports()
        .map(({ model, tokens }) => [model, tokens.input, tokens.output]),
    ).toEqual([
      ['claude-opus-5-5', 30, 10],
      ['claude-haiku-5-5', 5, 5],
    ]);
    turn.clear();
    expect(turn.spent).toBe(false);
  });

  it('skips replies without an id or usage, and ones Claude Code made up', () => {
    const turn = new ClaudeTurnUsage();
    expect(turn.add(reply(undefined, 'claude-opus-5-5', 10, 1))).toBe(false);
    expect(turn.add({ id: 'a', model: 'claude-opus-5-5' })).toBe(false);
    expect(turn.add(reply('b', '<synthetic>', 10, 1))).toBe(false);
    expect(turn.add(reply('c', 'claude-opus-5-5', 0, 0))).toBe(false);
    expect(turn.add('not a message')).toBe(false);
    expect(turn.spent).toBe(false);
  });
});
