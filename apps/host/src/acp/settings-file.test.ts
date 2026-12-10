import { describe, expect, it } from 'vitest';
import { fieldsOf, objectOf, withoutComments } from './settings-file.ts';

describe('withoutComments', () => {
  it('takes out comments and keeps strings as they are', () => {
    const text =
      '{\n  // a comment\n  "url": "https://x/*y*/", /* block */ "q": "a\\"//b"\n}';
    expect(JSON.parse(withoutComments(text))).toEqual({
      url: 'https://x/*y*/',
      q: 'a"//b',
    });
  });

  it('ends on unclosed comments and strings', () => {
    expect(withoutComments('{"a": 1} /* open')).toBe('{"a": 1} ');
    expect(withoutComments('{"a')).toBe('{"a');
    expect(withoutComments('"\\')).toBe('"\\');
  });
});

describe('objectOf', () => {
  it('reads an object and nothing else', () => {
    expect(objectOf('{"a": 1} // note')).toEqual({ a: 1 });
    expect(objectOf('[1]')).toBeUndefined();
    expect(objectOf('null')).toBeUndefined();
    expect(objectOf('{"a"')).toBeUndefined();
  });

  it('reads nested fields that are objects', () => {
    expect(fieldsOf({ a: { b: 1 } }, 'a')).toEqual({ b: 1 });
    expect(fieldsOf({ a: 'x' }, 'a')).toEqual({});
    expect(fieldsOf(undefined, 'a')).toEqual({});
  });
});
