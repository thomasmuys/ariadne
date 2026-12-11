/*
 * Just enough of Protocol Buffers' wire format to read the usage figures
 * out of another program's records, without their schema: the fields of
 * one message, by number. The bytes are untrusted, so every field read
 * moves on by at least one byte, and a message that breaks the format
 * reads as null rather than throwing.
 */

/** A field's value: a whole number, or bytes (text or a message inside). */
type ProtoValue = number | Uint8Array;

export interface ProtoField {
  number: number;
  value: ProtoValue;
}

/** Most fields read from one message: records hold a few dozen. */
const MAX_FIELDS = 10_000;

/** The fields of one message, or null when it isn't one. */
export function protoFields(bytes: Uint8Array): ProtoField[] | null {
  const fields: ProtoField[] = [];
  let at = 0;
  while (at < bytes.length) {
    if (fields.length >= MAX_FIELDS) return null;
    const tag = varint(bytes, at);
    if (!tag) return null;
    at = tag.end;
    const number = Math.floor(tag.value / 8);
    if (number === 0) return null;
    switch (tag.value % 8) {
      case 0: {
        const value = varint(bytes, at);
        if (!value) return null;
        fields.push({ number, value: value.value });
        at = value.end;
        break;
      }
      case 1:
        at += 8;
        break;
      case 2: {
        const length = varint(bytes, at);
        if (
          !length ||
          !Number.isSafeInteger(length.value) ||
          length.end + length.value > bytes.length
        )
          return null;
        fields.push({
          number,
          value: bytes.subarray(length.end, length.end + length.value),
        });
        at = length.end + length.value;
        break;
      }
      case 5:
        at += 4;
        break;
      default:
        return null;
    }
  }
  return at === bytes.length ? fields : null;
}

/** The last whole number under `number`, as Protocol Buffers reads it. */
export function protoNumber(
  fields: readonly ProtoField[],
  number: number,
): number | undefined {
  for (let index = fields.length - 1; index >= 0; index -= 1) {
    const field = fields[index];
    if (field?.number === number && typeof field.value === 'number')
      return field.value;
  }
  return undefined;
}

/** The first bytes under `number`. */
function protoBytes(
  fields: readonly ProtoField[],
  number: number,
): Uint8Array | undefined {
  for (const field of fields)
    if (field.number === number && typeof field.value !== 'number')
      return field.value;
  return undefined;
}

/** Every whole number under `number`, packed or not. */
export function protoNumbers(
  fields: readonly ProtoField[],
  number: number,
): number[] {
  const found: number[] = [];
  for (const field of fields) {
    if (field.number !== number) continue;
    if (typeof field.value === 'number') {
      found.push(field.value);
      continue;
    }
    for (let at = 0; at < field.value.length;) {
      const value = varint(field.value, at);
      if (!value) break;
      found.push(value.value);
      at = value.end;
    }
  }
  return found;
}

/** The message under `number`, read; null when there is none or it's broken. */
export function protoMessage(
  fields: readonly ProtoField[],
  number: number,
): ProtoField[] | null {
  const bytes = protoBytes(fields, number);
  return bytes ? protoFields(bytes) : null;
}

/** The text under `number`, if it is short, readable text. */
export function protoText(
  fields: readonly ProtoField[],
  number: number,
  maxBytes = 200,
): string | undefined {
  const bytes = protoBytes(fields, number);
  if (!bytes || bytes.length === 0 || bytes.length > maxBytes) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** Longest varint: ten bytes. */
const MAX_VARINT_BYTES = 10;

/**
 * The varint at `at` and where it ends; undefined when it runs off the
 * end. One past what a number holds exactly (a negative number is ten
 * bytes) reads as NaN, which no count takes, so the rest still reads.
 */
function varint(
  bytes: Uint8Array,
  at: number,
): { value: number; end: number } | undefined {
  let value = 0;
  let scale = 1;
  for (let index = 0; index < MAX_VARINT_BYTES; index += 1) {
    const byte = bytes[at + index];
    if (byte === undefined) return undefined;
    value += (byte & 0x7f) * scale;
    if (byte < 0x80)
      return {
        value: Number.isSafeInteger(value) ? value : Number.NaN,
        end: at + index + 1,
      };
    scale *= 128;
  }
  return undefined;
}
