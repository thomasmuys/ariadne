import { describe, expect, it } from 'vitest';
import {
  MAX_TABLE_BYTES,
  readLiteLlmPrices,
  readModel,
  UnreadableTable,
} from './litellm.ts';

const opus = {
  litellm_provider: 'anthropic',
  mode: 'chat',
  input_cost_per_token: 4e-6,
  output_cost_per_token: 2e-5,
  cache_read_input_token_cost: 2e-7,
  cache_creation_input_token_cost: 5e-6,
  input_cost_per_token_batches: 2e-6,
};

describe('LiteLLM price table', () => {
  it('reads each model’s prices by type of token, long-context tiers in order', () => {
    const table = readLiteLlmPrices(
      JSON.stringify({
        'Claude-Opus-5-5': opus,
        'gemini/gemini-3-pro': {
          mode: 'chat',
          input_cost_per_token: 2e-6,
          output_cost_per_token: 1.2e-5,
          cache_read_input_token_cost: 2e-7,
          input_cost_per_token_above_272k_tokens: 6e-6,
          input_cost_per_token_above_200k_tokens: 4e-6,
          output_cost_per_token_above_200k_tokens: 1.8e-5,
          cache_read_input_token_cost_above_200k_tokens: 4e-7,
          input_cost_per_token_above_200k_tokens_priority: 9e-6,
        },
      }),
    );
    expect(table['claude-opus-5-5']).toEqual({
      input: 4e-6,
      output: 2e-5,
      cacheRead: 2e-7,
      cacheWrite: 5e-6,
    });
    // Under its name alone; a tier without its own output price takes the base one.
    expect(table['gemini-3-pro']).toEqual({
      input: 2e-6,
      output: 1.2e-5,
      cacheRead: 2e-7,
      tiers: [
        { above: 200_000, input: 4e-6, output: 1.8e-5, cacheRead: 4e-7 },
        { above: 272_000, input: 6e-6, output: 1.2e-5, cacheRead: 2e-7 },
      ],
    });
  });

  it('keeps a plain name over a provider’s, and skips other providers and modes', () => {
    const table = readLiteLlmPrices(
      JSON.stringify({
        'anthropic/claude-opus-5-5': { ...opus, input_cost_per_token: 9e-6 },
        'claude-opus-5-5': opus,
        'bedrock/us-east-1/claude-x': opus,
        'azure/gpt-x': opus,
        'dall-e-9': { ...opus, mode: 'image_generation' },
        sample_spec: opus,
      }),
    );
    expect(Object.keys(table)).toEqual(['claude-opus-5-5']);
    expect(table['claude-opus-5-5']?.input).toBe(4e-6);
  });

  it('skips prices that are not prices, and models without both', () => {
    for (const entry of [
      null,
      'text',
      [],
      { input_cost_per_token: 1e-6 },
      { input_cost_per_token: -1, output_cost_per_token: 1e-6 },
      { input_cost_per_token: '1e-6', output_cost_per_token: 1e-6 },
      { input_cost_per_token: 5, output_cost_per_token: 1e-6 },
      { input_cost_per_token: Number.NaN, output_cost_per_token: 1e-6 },
    ])
      expect(readModel(entry), JSON.stringify(entry)).toBeUndefined();
    // A bad cache price is left out, not the model.
    expect(
      readModel({ ...opus, cache_read_input_token_cost: 'free' }),
    ).not.toHaveProperty('cacheRead');
  });

  it('caps tiers, names and the table, and says why it refuses one', () => {
    const tiers = Object.fromEntries(
      Array.from({ length: 20 }, (_, at) => [
        `input_cost_per_token_above_${at + 1}k_tokens`,
        1e-6,
      ]),
    );
    expect(readModel({ ...opus, ...tiers })?.tiers).toHaveLength(4);
    expect(
      readModel({ ...opus, input_cost_per_token_above_99999k_tokens: 1e-6 }),
    ).not.toHaveProperty('tiers');
    expect(
      readLiteLlmPrices(JSON.stringify({ ['x'.repeat(101)]: opus, ok: opus })),
    ).toHaveProperty('ok');
    const refused = (text: string) => {
      try {
        readLiteLlmPrices(text);
      } catch (error) {
        expect(error).toBeInstanceOf(UnreadableTable);
        return (error as Error).message;
      }
      return 'read';
    };
    expect(refused('{"a": ')).toBe('it is not valid JSON');
    expect(refused('[1, 2]')).toBe('it is not a list of models');
    expect(refused('null')).toBe('it is not a list of models');
    expect(refused('{"a": {"mode": "chat"}}')).toBe('it prices no models');
    expect(refused(' '.repeat(MAX_TABLE_BYTES + 1))).toBe('it is too large');
  });

  it('takes `__proto__` as a model name, not as the table’s prototype', () => {
    const table = readLiteLlmPrices(`{"__proto__": ${JSON.stringify(opus)}}`);
    expect(Object.getPrototypeOf(table)).toBeNull();
    expect(table['__proto__']?.input).toBe(4e-6);
  });

  it('reads the bundled snapshot’s current models', async () => {
    const { default: snapshot } = await import('./snapshot.json', {
      with: { type: 'json' },
    });
    expect(Date.parse(snapshot.fetchedAt)).not.toBeNaN();
    expect(Object.keys(snapshot.models).length).toBeGreaterThan(100);
    expect(snapshot.models).toHaveProperty('claude-opus-5-5');
    expect(snapshot.models).toHaveProperty('gpt-6-sol');
  });
});
