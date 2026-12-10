import { describe, expect, it } from 'vitest';
import { PlaceHistory, samePlace, type Place } from './places.ts';

const page = (id: string): Place => ({ kind: 'page', id });
const view = (name: string): Place => ({ kind: 'view', name });
const any = () => true;

describe('samePlace', () => {
  it('compares kind and every field', () => {
    expect(samePlace(page('a'), page('a'))).toBe(true);
    expect(samePlace(page('a'), page('b'))).toBe(false);
    expect(samePlace(page('a'), view('a'))).toBe(false);
    expect(
      samePlace(
        { kind: 'tasks', task: 't1' },
        { kind: 'tasks', task: undefined },
      ),
    ).toBe(false);
    expect(
      samePlace(
        { kind: 'view', name: 'project-home', project: 'p1' },
        { kind: 'view', name: 'project-home', project: 'p2' },
      ),
    ).toBe(false);
    expect(samePlace(undefined, undefined)).toBe(true);
    expect(samePlace(page('a'), undefined)).toBe(false);
  });
});

describe('PlaceHistory', () => {
  it('steps back and forward through many places', () => {
    const history = new PlaceHistory();
    for (const id of ['a', 'b', 'c']) history.visit(page(id));
    history.visit(view('home'));
    expect(history.step('back', any)).toEqual(page('c'));
    expect(history.step('back', any)).toEqual(page('b'));
    expect(history.step('back', any)).toEqual(page('a'));
    expect(history.step('back', any)).toBeUndefined();
    expect(history.current).toEqual(page('a'));
    expect(history.step('forward', any)).toEqual(page('b'));
    expect(history.step('forward', any)).toEqual(page('c'));
    expect(history.step('forward', any)).toEqual(view('home'));
    expect(history.canStep('forward', any)).toBe(false);
    expect(history.step('forward', any)).toBeUndefined();
  });

  it('adds nothing for the place it is at', () => {
    const history = new PlaceHistory();
    history.visit(page('a'));
    history.visit(page('a'));
    history.visit(page('b'));
    history.step('back', any);
    // Coming back to where the history already is, as a step does.
    history.visit(page('a'));
    expect(history.canStep('back', any)).toBe(false);
    expect(history.canStep('forward', any)).toBe(true);
  });

  it('drops the places ahead when the user goes somewhere new', () => {
    const history = new PlaceHistory();
    for (const id of ['a', 'b', 'c']) history.visit(page(id));
    history.step('back', any);
    history.step('back', any);
    history.visit(view('chat'));
    expect(history.canStep('forward', any)).toBe(false);
    expect(history.step('back', any)).toEqual(page('a'));
  });

  it('skips places that are gone, both ways', () => {
    const history = new PlaceHistory();
    for (const id of ['a', 'gone', 'c']) history.visit(page(id));
    const usable = (place: Place) =>
      !(place.kind === 'page' && place.id === 'gone');
    expect(history.step('back', usable)).toEqual(page('a'));
    expect(history.step('forward', usable)).toEqual(page('c'));
    history.visit(page('gone-too'));
    const none = () => false;
    expect(history.canStep('back', none)).toBe(false);
    // Nothing found: the history stays where it was.
    expect(history.step('back', none)).toBeUndefined();
    expect(history.current).toEqual(page('gone-too'));
  });

  it('keeps only the newest places', () => {
    const history = new PlaceHistory(3);
    for (const id of ['a', 'b', 'c', 'd']) history.visit(page(id));
    expect(history.step('back', any)).toEqual(page('c'));
    expect(history.step('back', any)).toEqual(page('b'));
    expect(history.step('back', any)).toBeUndefined();
  });
});
