import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copilotProblemIn, copilotSignInProblem } from './copilot-settings.ts';

const NAME = '~/.copilot/providers.json';

describe('models the user brings to Copilot CLI', () => {
  it('lets a run through with no providers, or an empty file', () => {
    for (const text of [undefined, '', '  ', '{}', '[]', '{"providers":[]}'])
      expect(copilotProblemIn(text, NAME)).toBeUndefined();
  });

  it('refuses a file that names a provider or a model', () => {
    for (const text of [
      '{"providers":[{"id":"openai","baseUrl":"https://api.openai.com/v1"}]}',
      '{"models":{"llama":{"provider":"ollama"}}}',
      '[{"id":"anthropic"}]',
      '// Saved by /model\n{"providers":[{"id":"x"}]}',
    ])
      expect(copilotProblemIn(text, NAME)).toContain(
        'models you bring yourself (~/.copilot/providers.json)',
      );
  });

  it('refuses a file it cannot read, since what it would use is not known', () => {
    expect(copilotProblemIn('{"providers":', NAME)).toContain(
      'could not read ~/.copilot/providers.json',
    );
  });
});

describe('copilotSignInProblem', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ariadne-copilot-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('reads providers.json in its home folder, or in COPILOT_HOME', async () => {
    expect(await copilotSignInProblem({ home })).toBeUndefined();
    mkdirSync(join(home, '.copilot'));
    writeFileSync(
      join(home, '.copilot', 'providers.json'),
      '{"providers":[{"id":"x"}]}',
    );
    expect(await copilotSignInProblem({ home })).toContain(NAME);

    const other = join(home, 'other');
    mkdirSync(other);
    const env = { COPILOT_HOME: other };
    expect(await copilotSignInProblem({ home, env })).toBeUndefined();
    writeFileSync(join(other, 'providers.json'), '[{"id":"x"}]');
    expect(await copilotSignInProblem({ home, env })).toContain(
      join(other, 'providers.json'),
    );
  });

  it('stops a run when providers.json is there but cannot be read', async () => {
    mkdirSync(join(home, '.copilot', 'providers.json'), { recursive: true });
    expect(await copilotSignInProblem({ home })).toContain(
      'could not read ~/.copilot/providers.json',
    );
  });
});
