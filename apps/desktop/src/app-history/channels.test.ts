import { describe, expect, it } from 'vitest';
import { historyStepOf } from './channels.ts';

describe('historyStepOf', () => {
  it('reads the mouse’s back and forward buttons', () => {
    expect(historyStepOf('browser-backward')).toBe('back');
    expect(historyStepOf('browser-forward')).toBe('forward');
  });

  it('leaves other app commands alone', () => {
    expect(historyStepOf('media-play-pause')).toBeUndefined();
    expect(historyStepOf('browser-refresh')).toBeUndefined();
  });
});
