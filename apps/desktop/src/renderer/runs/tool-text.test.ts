import { describe, expect, it } from 'vitest';
import { prettyInput, toolSummary } from './tool-text.ts';

describe('toolSummary', () => {
  it('shows the command, file or pattern a tool works on', () => {
    expect(toolSummary('Bash', '{"command":"pnpm  test\\n--run"}')).toBe(
      'pnpm test --run',
    );
    expect(
      toolSummary('Edit', '{"old_string":"a","file_path":"src/a.ts"}'),
    ).toBe('src/a.ts');
    expect(toolSummary('mcp__x__y', '{"n":1,"q":"hello"}')).toBe('hello');
    expect(toolSummary('TodoWrite', '{"todos":[]}')).toBe('');
  });

  it('shows input cut short by the host as it came', () => {
    expect(toolSummary('Bash', '{"command":"echo hi')).toBe(
      '{"command":"echo hi',
    );
    expect(prettyInput('{"command":"echo hi')).toBe('{"command":"echo hi');
    expect(
      toolSummary('Bash', `{"command":"${'x'.repeat(400)}"}`),
    ).toHaveLength(161);
  });
});
