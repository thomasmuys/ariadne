/**
 * An object's fields, or none when it is no object. Agents' messages come
 * from another program, so harnesses read every field through this.
 */
export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
