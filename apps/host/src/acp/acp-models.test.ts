import { MAX_MODEL_LABEL_CHARS, MAX_RUN_MODELS } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { sessionModel, sessionModels } from './acp-models.ts';

describe('sessionModels', () => {
  it('reads `models.availableModels`, in the agent’s order', () => {
    expect(
      sessionModels({
        models: {
          availableModels: [
            { modelId: 'auto', name: 'Auto' },
            { modelId: 'gpt-5.4', name: ' GPT-5.4 ', _meta: {} },
            { modelId: 'claude-sonnet-4.6' },
          ],
          currentModelId: 'auto',
        },
      }),
    ).toEqual([
      { id: 'auto', label: 'Auto' },
      { id: 'gpt-5.4', label: 'GPT-5.4' },
      { id: 'claude-sonnet-4.6', label: 'claude-sonnet-4.6' },
    ]);
  });

  it('falls back to the `model` config option', () => {
    expect(
      sessionModels({
        configOptions: [
          { id: 'mode', options: [{ value: 'agent', name: 'Agent' }] },
          {
            id: 'model',
            currentValue: 'gpt-5.4',
            options: [{ value: 'gpt-5.4', name: 'GPT-5.4' }],
          },
        ],
      }),
    ).toEqual([{ id: 'gpt-5.4', label: 'GPT-5.4' }]);
  });

  it('leaves out what is no model name, repeats and the overflow', () => {
    const many = Array.from({ length: MAX_RUN_MODELS + 5 }, (_, i) => ({
      modelId: `m-${i}`,
      name: 'x'.repeat(MAX_MODEL_LABEL_CHARS + 50),
    }));
    const listed = sessionModels({
      models: {
        availableModels: [
          { modelId: '../etc', name: 'Bad' },
          { modelId: 42 },
          null,
          'gpt-5',
          { modelId: 'm-0', name: 'First' },
          ...many,
        ],
      },
    });
    expect(listed[0]).toEqual({ id: 'm-0', label: 'First' });
    expect(listed).toHaveLength(MAX_RUN_MODELS);
    expect(listed[1]?.label).toHaveLength(MAX_MODEL_LABEL_CHARS);
  });

  it('lists none when the agent names none', () => {
    expect(sessionModels({})).toEqual([]);
    expect(sessionModels({ models: 'all', configOptions: {} })).toEqual([]);
  });
});

describe('sessionModel', () => {
  it('reads the model in use from either form', () => {
    expect(sessionModel({ models: { currentModelId: 'gpt-5.4' } })).toBe(
      'gpt-5.4',
    );
    expect(
      sessionModel({ configOptions: [{ id: 'model', currentValue: 'auto' }] }),
    ).toBe('auto');
    expect(sessionModel({})).toBeUndefined();
  });
});
