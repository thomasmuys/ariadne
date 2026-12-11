import { describe, expect, it } from 'vitest';
import {
  protoFields,
  protoMessage,
  protoNumber,
  protoNumbers,
  protoText,
} from './proto.ts';

const bytes = (...values: number[]) => Uint8Array.from(values);

describe('reading Protocol Buffers without a schema', () => {
  it('reads numbers, text, packed numbers and messages inside', () => {
    // 1: 150, 2: "hi", 3: [1, 300] packed, 4: { 1: 7 }
    const fields = protoFields(
      bytes(
        0x08,
        0x96,
        0x01,
        0x12,
        0x02,
        0x68,
        0x69,
        0x1a,
        0x03,
        0x01,
        0xac,
        0x02,
        0x22,
        0x02,
        0x08,
        0x07,
      ),
    );
    expect(fields && protoNumber(fields, 1)).toBe(150);
    expect(fields && protoText(fields, 2)).toBe('hi');
    expect(fields && protoNumbers(fields, 3)).toEqual([1, 300]);
    const inner = fields && protoMessage(fields, 4);
    expect(inner && protoNumber(inner, 1)).toBe(7);
  });

  it('passes over fixed-width fields', () => {
    const fields = protoFields(
      bytes(0x09, 1, 2, 3, 4, 5, 6, 7, 8, 0x15, 1, 2, 3, 4, 0x18, 0x05),
    );
    expect(fields && protoNumber(fields, 3)).toBe(5);
  });

  it.each([
    ['a varint that runs off the end', bytes(0x08, 0x96)],
    ['bytes longer than the record', bytes(0x12, 0x05, 0x68)],
    ['a fixed field cut short', bytes(0x09, 1, 2)],
    ['field number 0', bytes(0x00, 0x01)],
    ['an unknown wire type', bytes(0x0b)],
    [
      'a varint past what a number holds',
      bytes(0x08, ...Array(10).fill(0xff), 0x01),
    ],
  ])('refuses %s', (_, record) => {
    expect(protoFields(record)).toBeNull();
  });

  it('reads a negative number as no count, and the fields after it', () => {
    // 1: -1 as int64 (ten bytes), 2: 5
    const fields = protoFields(
      bytes(0x08, ...Array<number>(9).fill(0xff), 0x01, 0x10, 0x05),
    );
    expect(fields && protoNumber(fields, 1)).toBeNaN();
    expect(fields && protoNumber(fields, 2)).toBe(5);
  });

  it('reads no text that isn’t text', () => {
    const fields = protoFields(bytes(0x12, 0x02, 0xff, 0xfe));
    expect(fields && protoText(fields, 2)).toBeUndefined();
  });

  it('ends on any bytes at all', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % 256;
    };
    expect(() => {
      for (let round = 0; round < 2_000; round += 1) {
        const record = Uint8Array.from({ length: random() }, random);
        const fields = protoFields(record);
        if (fields)
          for (const field of fields) protoMessage([field], field.number);
      }
    }).not.toThrow();
  });
});
