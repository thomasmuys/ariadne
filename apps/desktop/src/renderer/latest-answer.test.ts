import { describe, expect, it } from 'vitest';
import { latestAnswer, latestAnswerPer } from './latest-answer.ts';

describe('latestAnswer', () => {
  it('keeps only the newest request of its kind', () => {
    const lists = latestAnswer();
    const first = lists.ask();
    const second = lists.ask();
    expect(first.stale()).toBe(true);
    expect(second.stale()).toBe(false);
    expect(second.order).toBeGreaterThan(first.order);
  });

  it('drops every answer on its way after a write or a close', () => {
    const lists = latestAnswer();
    const asked = lists.ask();
    lists.drop();
    expect(asked.stale()).toBe(true);
    expect(lists.ask().stale()).toBe(false);
  });

  it('waits on the newest request without sending another', () => {
    const lists = latestAnswer();
    const asked = lists.ask();
    const waiting = lists.last();
    expect(waiting.order).toBe(asked.order);
    expect(waiting.stale()).toBe(false);
    lists.ask();
    expect(waiting.stale()).toBe(true);
  });

  it('goes stale once the view is closed', () => {
    let open = true;
    const lists = latestAnswer(() => open);
    const asked = lists.ask();
    open = false;
    expect(asked.stale()).toBe(true);
    open = true;
    expect(asked.stale()).toBe(false);
  });

  it('keeps kinds apart', () => {
    const lists = latestAnswer();
    const items = latestAnswer();
    const item = items.ask();
    lists.ask();
    lists.drop();
    expect(item.stale()).toBe(false);
  });
});

describe('latestAnswerPer', () => {
  it('keeps the newest request per key', () => {
    const saves = latestAnswerPer<string>();
    const a1 = saves.ask('a');
    const b1 = saves.ask('b');
    const a2 = saves.ask('a');
    expect(a1.stale()).toBe(true);
    expect(a2.stale()).toBe(false);
    expect(b1.stale()).toBe(false);
  });

  it('drops one key or every key', () => {
    const loads = latestAnswerPer<string>();
    const a = loads.ask('a');
    const b = loads.ask('b');
    loads.drop('a');
    expect(a.stale()).toBe(true);
    expect(b.stale()).toBe(false);
    loads.drop();
    expect(b.stale()).toBe(true);
    expect(loads.ask('b').stale()).toBe(false);
    expect(loads.ask('a').stale()).toBe(false);
  });

  it('goes stale once the view is closed', () => {
    let open = true;
    const loads = latestAnswerPer<number>(() => open);
    const asked = loads.ask(1);
    open = false;
    expect(asked.stale()).toBe(true);
  });
});
