import { z } from 'zod';

export interface ValidationIssue {
  readonly code: 'required' | 'type' | 'format' | 'size' | 'unknown';
  readonly path: string;
  readonly message: string;
}

/** Never include submitted values, private paths, or third-party messages. */
export function validationIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.slice(0, 8).map((issue) => {
    const code: ValidationIssue['code'] =
      issue.code === 'invalid_type'
        ? issue.message.endsWith('received undefined')
          ? 'required'
          : 'type'
        : issue.code === 'too_big'
          ? 'size'
          : issue.code === 'unrecognized_keys'
            ? 'unknown'
            : issue.code === 'custom'
              ? issue.message === 'Note exceeds admission limits' ||
                issue.message === 'Note is too large'
                ? 'size'
                : 'format'
              : 'format';
    const path = issue.path
      .slice(0, 8)
      .map((part) =>
        typeof part === 'number'
          ? `[${String(part)}]`
          : /^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(String(part))
            ? String(part)
            : 'field',
      )
      .join('.')
      .slice(0, 128);
    return {
      code,
      path,
      message: {
        required: 'This field is required.',
        type: 'This field has an invalid type.',
        format: 'This field has an invalid format.',
        size: 'This field exceeds its limit.',
        unknown: 'Unexpected field.',
      }[code],
    };
  });
}

export const uuidV4Schema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
export const sequenceSchema = z.number().int().nonnegative();

/** An iterative admission limit protects every recursive parser and serializer. */
export function hasBoundedShape(value: unknown): boolean {
  const seen = new WeakSet<object>();
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let units = 0;
  let entries = 0;
  while (pending.length) {
    const next = pending.pop();
    if (!next) break;
    if (next.depth > 64 || ++entries > 20_000) return false;
    if (typeof next.value === 'string') {
      units += next.value.length;
      if (units > 2_000_000) return false;
    } else if (typeof next.value === 'object' && next.value !== null) {
      if (seen.has(next.value)) return false;
      seen.add(next.value);
      if (Array.isArray(next.value) && next.value.length > 20_000) return false;
      let values: [string, unknown][];
      try {
        values = Object.entries(next.value);
      } catch {
        return false;
      }
      units += values.length;
      if (units > 2_000_000) return false;
      for (const [key, entry] of values) {
        units += key.length;
        pending.push({ value: entry, depth: next.depth + 1 });
      }
    }
  }
  return true;
}
