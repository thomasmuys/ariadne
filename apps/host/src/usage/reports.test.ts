import { priceUsage, type PriceList } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  acpUsage,
  claudeUsage,
  codexUsage,
  modelServerUsage,
} from './reports.ts';
import { modelName } from './counts.ts';

describe('usage reports', () => {
  it("reads Claude Code's modelUsage, one report per model", () => {
    expect(
      claudeUsage({
        'claude-opus-5-5[1m]': {
          inputTokens: 1200,
          outputTokens: 300,
          thinkingTokens: 120,
          cacheReadInputTokens: 50_000,
          cacheCreationInputTokens: 4000,
          webSearchRequests: 0,
          costUSD: 0.42,
          contextWindow: 1_000_000,
          maxOutputTokens: 64_000,
        },
        'claude-haiku-5-5': { inputTokens: 10, outputTokens: 2 },
      }),
    ).toEqual({
      cumulative: 'model',
      reports: [
        {
          model: 'claude-opus-5-5[1m]',
          tokens: {
            input: 1200,
            cacheRead: 50_000,
            cacheWrite: 4000,
            output: 300,
            reasoning: 120,
          },
          costUsd: 0.42,
          reported: true,
        },
        {
          model: 'claude-haiku-5-5',
          tokens: {
            input: 10,
            cacheRead: 0,
            cacheWrite: 0,
            output: 2,
            reasoning: 0,
          },
          costUsd: null,
          reported: true,
        },
      ],
    });
  });

  it("takes cached input out of Codex's input", () => {
    expect(
      codexUsage(
        {
          threadId: 't1',
          turnId: 'u1',
          tokenUsage: {
            total: {
              totalTokens: 2500,
              inputTokens: 2000,
              cachedInputTokens: 1500,
              cacheWriteInputTokens: 100,
              outputTokens: 500,
              reasoningOutputTokens: 200,
            },
            last: {},
            modelContextWindow: null,
          },
        },
        'gpt-6.2-astra',
      )?.reports,
    ).toEqual([
      {
        model: 'gpt-6.2-astra',
        tokens: {
          input: 400,
          cacheRead: 1500,
          cacheWrite: 100,
          output: 500,
          reasoning: 200,
        },
        costUsd: null,
        reported: true,
      },
    ]);
    expect(codexUsage({ threadId: 't1' }, null)).toBeUndefined();
  });

  it("reads an ACP agent's usage and its session cost in dollars only", () => {
    const answer = {
      stopReason: 'end_turn',
      usage: {
        totalTokens: 180,
        inputTokens: 100,
        outputTokens: 30,
        thoughtTokens: 10,
        cachedReadTokens: 40,
        cachedWriteTokens: 10,
      },
    };
    expect(
      acpUsage(answer, 'gpt-5.4', { amount: 0.03, currency: 'USD' }).reports,
    ).toEqual([
      {
        model: 'gpt-5.4',
        tokens: {
          input: 50,
          cacheRead: 40,
          cacheWrite: 10,
          output: 30,
          reasoning: 10,
        },
        costUsd: 0.03,
        reported: true,
      },
    ]);
    expect(
      acpUsage({ stopReason: 'end_turn' }, null, {
        amount: 2,
        currency: 'credits',
      }).reports,
    ).toEqual([
      {
        model: null,
        tokens: {
          input: 0,
          cacheRead: 0,
          cacheWrite: 0,
          output: 0,
          reasoning: 0,
        },
        costUsd: null,
        reported: false,
      },
    ]);
  });

  it('takes cached input out of an ACP turn, as Gemini and Copilot count it', () => {
    // Gemini CLI 0.73: a 4,321-token prompt with 4,000 of it cached.
    const gemini = acpUsage(
      {
        usage: { inputTokens: 4321, cachedReadTokens: 4000, outputTokens: 20 },
      },
      'gemini-2.5-pro',
      undefined,
    ).reports[0];
    expect(gemini?.tokens).toMatchObject({ input: 321, cacheRead: 4000 });
    // Copilot CLI 1.0.125: "↑ 1.2k (1.0k cached)".
    const copilot = acpUsage(
      { usage: { inputTokens: 1234, cachedReadTokens: 1000, outputTokens: 5 } },
      'gpt-5.4',
      undefined,
    ).reports[0];
    expect(copilot?.tokens).toMatchObject({ input: 234, cacheRead: 1000 });
    // Each prompt token is priced once: 321 at the input rate, 4,000 cached.
    const prices: PriceList = new Map([
      ['gemini-2.5-pro', { input: 1e-6, output: 1e-5, cacheRead: 1e-7 }],
    ]);
    const price = priceUsage(prices, {
      tool: 'gemini',
      model: 'gemini-2.5-pro',
      tokens: gemini!.tokens,
    });
    expect(price.kind === 'priced' && price.usd).toBeCloseTo(
      321e-6 + 4000e-7 + 20e-5,
      12,
    );
    // A count that says less input than cache never goes below nothing.
    expect(
      acpUsage({ usage: { inputTokens: 10, cachedReadTokens: 40 } }, null, null)
        .reports[0]?.tokens.input,
    ).toBe(0);
  });

  it("reads the AI SDK's usage from a local model server", () => {
    expect(
      modelServerUsage(
        {
          inputTokens: 900,
          inputTokenDetails: {
            noCacheTokens: 600,
            cacheReadTokens: 300,
            cacheWriteTokens: undefined,
          },
          outputTokens: 80,
          outputTokenDetails: { textTokens: 60, reasoningTokens: 20 },
        },
        'qwen3:8b',
      ),
    ).toEqual({
      cumulative: false,
      reports: [
        {
          model: 'qwen3:8b',
          tokens: {
            input: 600,
            cacheRead: 300,
            cacheWrite: 0,
            output: 80,
            reasoning: 20,
          },
          costUsd: null,
          reported: true,
        },
      ],
    });
    // A server that sends no usage leaves a turn that says so.
    expect(modelServerUsage(undefined, 'qwen3:8b').reports[0]?.reported).toBe(
      false,
    );
  });

  it('believes no count or name another program sends without checking it', () => {
    const [report] = claudeUsage({
      ['x'.repeat(500)]: {
        inputTokens: -5,
        outputTokens: Number.POSITIVE_INFINITY,
        cacheReadInputTokens: '12',
        cacheCreationInputTokens: 1e20,
        costUSD: -1,
      },
    }).reports;
    expect(report).toEqual({
      model: 'x'.repeat(100),
      tokens: {
        input: 0,
        cacheRead: 0,
        cacheWrite: 1e12,
        output: 0,
        reasoning: 0,
      },
      costUsd: null,
      reported: true,
    });
    expect(claudeUsage('nonsense').reports).toEqual([]);
    expect(
      claudeUsage(
        Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`m${i}`, {}])),
      ).reports,
    ).toHaveLength(20);
    expect(modelName('gpt\u0000-5\n')).toBe('gpt-5');
    expect(modelName('   ')).toBeNull();
    expect(modelName(42)).toBeNull();
  });
});
