import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { ModelFactory } from '../ai/ai.ts';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/**
 * A model for tests that streams whatever `answer` makes of the request:
 * its instructions and messages, as JSON text.
 */
export function answeringModel(
  answer: (request: string) => string,
): ModelFactory {
  return () =>
    new MockLanguageModelV4({
      doStream: async ({ prompt }) => {
        const chunks: LanguageModelV4StreamPart[] = [
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 't' },
          {
            type: 'text-delta',
            id: 't',
            delta: answer(JSON.stringify(prompt)),
          },
          { type: 'text-end', id: 't' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage,
          },
        ];
        return { stream: simulateReadableStream({ chunks }) };
      },
    });
}
