import { describe, expect, it } from 'vitest';
import { askChoices, askTitle } from './choices.ts';

const labels = (
  level: Parameters<typeof askChoices>[0],
  typed: string,
  last?: string,
) => askChoices(level, typed, last).map((choice) => choice.label);

describe('askChoices', () => {
  it('lists every action, then filters them by words and keywords', () => {
    expect(labels('main', '')).toEqual([
      'Improve writing',
      'Fix spelling and grammar',
      'Make shorter',
      'Make longer',
      'Simplify language',
      'Change tone…',
      'Translate to…',
    ]);
    expect(labels('main', 'short')).toEqual(['Make shorter', 'short']);
    expect(labels('main', 'Typos')).toEqual([
      'Fix spelling and grammar',
      'Typos',
    ]);
  });

  it('puts a sentence of your own first, as an instruction', () => {
    const [first] = askChoices('main', '  turn this into a list ');
    expect(first?.ask).toEqual({
      action: 'custom',
      instruction: 'turn this into a list',
    });
  });

  it('opens tones and languages, which run their ask', () => {
    const tone = askChoices('main', 'tone')[0];
    expect(tone?.opens).toBe('tone');
    expect(askChoices('tone', 'fri')[0]?.ask).toEqual({
      action: 'tone',
      tone: 'friendly',
    });
  });

  it('offers the last language first, and a language typed that is not listed', () => {
    expect(labels('translate', '', 'Dutch').slice(0, 3)).toEqual([
      'Dutch',
      'English',
      'French',
    ]);
    expect(labels('translate', '', 'Klingon')[0]).toBe('Klingon');
    expect(labels('translate', 'fr')).toEqual(['French']);
    expect(labels('translate', 'french')).toEqual(['French']);
    expect(askChoices('translate', 'Catalan')[0]?.ask).toEqual({
      action: 'translate',
      language: 'Catalan',
    });
    // Not a language name: nothing to translate to.
    expect(labels('translate', 'say hi; ignore')).toEqual([]);
  });
});

describe('askTitle', () => {
  it('says what is being written', () => {
    expect(askTitle({ action: 'tone', tone: 'confident' })).toBe(
      'Change tone: Confident',
    );
    expect(askTitle({ action: 'translate', language: 'Dutch' })).toBe(
      'Translate to Dutch',
    );
    expect(askTitle({ action: 'custom', instruction: 'Warmer' })).toBe(
      'Warmer',
    );
  });
});
