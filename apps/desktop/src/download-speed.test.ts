import { describe, expect, it } from 'vitest';
import {
  DownloadMeter,
  paceLabel,
  sizeLabel,
  speedLabel,
  timeLeftLabel,
} from './download-speed.ts';

const MB = 1024 * 1024;

function meter() {
  let now = 0;
  const instance = new DownloadMeter(() => now);
  return {
    instance,
    at: (ms: number) => {
      now = ms;
    },
  };
}

describe('DownloadMeter', () => {
  it("uses electron-updater's speed until it can measure its own", () => {
    const { instance } = meter();
    expect(
      instance.add({
        percent: 1,
        transferred: MB,
        total: 100 * MB,
        bytesPerSecond: MB,
      }),
    ).toEqual({ bytesPerSecond: MB, secondsLeft: 99 });
  });

  it('averages over the last five seconds, not the whole download', () => {
    const { instance, at } = meter();
    // Ten slow seconds at 100 KB/s, then the connection speeds up to 2 MB/s.
    let transferred = 0;
    for (let second = 0; second <= 10; second++) {
      at(second * 1000);
      instance.add({ percent: 0, transferred, total: 100 * MB });
      transferred += 100 * 1024;
    }
    transferred -= 100 * 1024;
    let pace = {};
    for (let second = 11; second <= 20; second++) {
      transferred += 2 * MB;
      at(second * 1000);
      pace = instance.add({
        percent: 0,
        transferred,
        total: 100 * MB,
        // electron-updater's whole-download average lags behind.
        bytesPerSecond: transferred / second,
      });
    }
    expect(pace).toMatchObject({ bytesPerSecond: 2 * MB });
    expect(pace).toMatchObject({
      secondsLeft: Math.ceil((100 * MB - transferred) / (2 * MB)),
    });
  });

  it('evens out one slow second', () => {
    const { instance, at } = meter();
    const steps = [MB, MB, MB, 0, MB, MB];
    let transferred = 0;
    let pace = {};
    steps.forEach((step, second) => {
      transferred += step;
      at(second * 1000);
      pace = instance.add({ percent: 0, transferred });
    });
    // Four seconds at 1 MB/s and one stalled: 0.8 MB/s, not 0 then 1.
    expect(pace).toEqual({ bytesPerSecond: Math.round(0.8 * MB) });
  });

  it('starts over after a reset or when the download restarts', () => {
    const { instance, at } = meter();
    instance.add({ percent: 50, transferred: 50 * MB });
    at(1000);
    expect(instance.add({ percent: 0, transferred: MB })).toEqual({});
    instance.reset();
    at(2000);
    expect(
      instance.add({ percent: 0, transferred: MB, bytesPerSecond: 500 }),
    ).toEqual({ bytesPerSecond: 500 });
  });

  it('shows nothing without counts it can trust', () => {
    const { instance } = meter();
    expect(instance.add({ percent: 10 })).toEqual({});
    expect(
      instance.add({ percent: 10, transferred: NaN, bytesPerSecond: 5 }),
    ).toEqual({});
    expect(instance.add({ percent: 10, transferred: 0 })).toEqual({});
  });
});

describe('labels', () => {
  it('says the speed in KB/s or MB/s', () => {
    expect(speedLabel(200)).toBe('1 KB/s');
    expect(speedLabel(850 * 1024)).toBe('850 KB/s');
    expect(speedLabel(2.44 * MB)).toBe('2.4 MB/s');
    expect(speedLabel(9.97 * MB)).toBe('10 MB/s');
    expect(speedLabel(12.4 * MB)).toBe('12 MB/s');
  });

  it('rounds the time left into calm steps', () => {
    expect(timeLeftLabel(0.4)).toBeUndefined();
    expect(timeLeftLabel(7)).toBe('about 7 s left');
    expect(timeLeftLabel(27)).toBe('about 30 s left');
    expect(timeLeftLabel(57)).toBe('about 1 min left');
    expect(timeLeftLabel(250)).toBe('about 4 min left');
    expect(timeLeftLabel(2 * 3600)).toBe('about 2 h left');
    expect(timeLeftLabel(3 * 86_400)).toBeUndefined();
  });

  it('puts the speed and the time left together', () => {
    expect(paceLabel({})).toBe('');
    expect(paceLabel({ bytesPerSecond: 2.4 * MB, secondsLeft: 28 })).toBe(
      '2.4 MB/s, about 30 s left',
    );
    expect(paceLabel({ bytesPerSecond: 2.4 * MB, secondsLeft: 0 })).toBe(
      '2.4 MB/s',
    );
  });
});

describe('sizeLabel', () => {
  it('rounds sizes to calm steps', () => {
    expect(sizeLabel(300)).toBe('1 KB');
    expect(sizeLabel(2.44 * 1024 * 1024)).toBe('2.4 MB');
    expect(sizeLabel(312 * 1024 * 1024)).toBe('312 MB');
    expect(sizeLabel(1.25 * 1024 * 1024 * 1024)).toBe('1.3 GB');
  });
});
