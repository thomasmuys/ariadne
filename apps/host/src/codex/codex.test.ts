import { describe, expect, it } from 'vitest';
import { codexEnv, codexErrorText, codexSignInProblem } from './codex.ts';

describe('codexEnv', () => {
  it('drops API keys and Ariadne’s own settings so the ChatGPT plan is used', () => {
    expect(
      codexEnv({
        PATH: '/bin',
        CODEX_HOME: '/home/t/.codex',
        OPENAI_API_KEY: 'sk-1',
        codex_api_key: 'sk-2',
        OPENAI_BASE_URL: 'https://proxy',
        AZURE_OPENAI_API_KEY: 'az',
        ELECTRON_RUN_AS_NODE: '1',
        ARIADNE_DATA_DIR: '/data',
      }),
    ).toEqual({ PATH: '/bin', CODEX_HOME: '/home/t/.codex' });
  });
});

describe('codexSignInProblem', () => {
  it('lets a ChatGPT sign-in through', () => {
    expect(
      codexSignInProblem({
        account: { type: 'chatgpt' },
        requiresOpenaiAuth: true,
      }),
    ).toBeUndefined();
  });

  it('refuses API keys, other providers and no sign-in, saying what to do', () => {
    expect(
      codexSignInProblem({
        account: { type: 'apiKey' },
        requiresOpenaiAuth: true,
      }),
    ).toMatch(/API key.*codex logout.*codex login/);
    expect(
      codexSignInProblem({
        account: { type: 'amazonBedrock' },
        requiresOpenaiAuth: false,
      }),
    ).toMatch(/amazonBedrock, not your ChatGPT plan/);
    expect(
      codexSignInProblem({ account: null, requiresOpenaiAuth: true }),
    ).toMatch(/^Codex is not signed in: run `codex login`/);
    expect(
      codexSignInProblem({ account: null, requiresOpenaiAuth: false }),
    ).toMatch(/another model provider/);
  });
});

describe('codexErrorText', () => {
  it('turns known errors into words for the user, named or keyed', () => {
    expect(codexErrorText('429', 'usageLimitExceeded')).toMatch(
      /usage limit reached/,
    );
    expect(
      codexErrorText('401', { unauthorized: { httpStatusCode: 401 } }),
    ).toMatch(/not signed in/);
  });

  it('falls back to Codex’s own message', () => {
    expect(codexErrorText('Sandbox broke', { sandboxError: {} })).toBe(
      'Sandbox broke',
    );
    expect(codexErrorText('', null)).toBe('Codex reported an error.');
  });
});
