/** A missing, malformed, unexpected, or non-success result never passes. */
export function assertRequiredChecks(value: unknown): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected a needs object');
  }
  const expected = ['quality', 'controls'];
  const entries: [string, unknown][] = Object.entries(value);
  if (
    entries.length !== expected.length ||
    entries.some(([name]) => !expected.includes(name))
  ) {
    throw new Error('Required job set differs from quality, controls');
  }
  for (const [name, job] of entries) {
    if (
      typeof job !== 'object' ||
      job === null ||
      !('result' in job) ||
      job.result !== 'success'
    ) {
      throw new Error(`Required job ${name} did not succeed`);
    }
  }
}
