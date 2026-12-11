import {
  ConnectionMethods,
  type AddedConnection,
  type SignIn,
} from '@ariadne/contracts';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { runSignOut, SignIns, type SignInPrograms } from './sign-ins.ts';
import { signInPage } from './sign-in-runner.ts';

describe('signInPage', () => {
  it('finds the first https address the tool printed', () => {
    expect(
      signInPage(
        'Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL:\n\nhttps://auth.openai.com/oauth/authorize?response_type=code&state=x\n',
      ),
    ).toBe(
      'https://auth.openai.com/oauth/authorize?response_type=code&state=x',
    );
  });

  it('skips what is too long or not an address', () => {
    expect(signInPage(`https://${'a'.repeat(5000)}`)).toBeNull();
    expect(signInPage('visit http://example.com')).toBeNull();
    expect(signInPage(`https://${'a'.repeat(5000)} https://ok.example/x`)).toBe(
      'https://ok.example/x',
    );
    expect(signInPage('nothing here')).toBeNull();
  });
});

describe('connections.signInCode', () => {
  it('takes a code on one line only', () => {
    const params = ConnectionMethods['connections.signInCode'].params;
    expect(params.parse({ id: 'claude', code: ' abc#def ' }).code).toBe(
      'abc#def',
    );
    expect(params.safeParse({ id: 'claude', code: 'a\nb' }).success).toBe(
      false,
    );
  });
});

describe.skipIf(process.platform === 'win32')('SignIns', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sign-ins-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let signIns: SignIns | undefined;
  afterEach(() => {
    signIns?.close();
    signIns = undefined;
  });

  function standIn(name: string, script: string): string {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  /**
   * Claude Code as its sign-in behaves: prints the page, then waits for a
   * code on its input or for the browser. Writes how it was started.
   */
  const claude = standIn(
    'claude',
    `folder="\${CLAUDE_CONFIG_DIR:-${dir}/default}"
mkdir -p "$folder"
echo "$* token=\${CLAUDE_CODE_OAUTH_TOKEN:-none}" > "$folder/started"
[ "$1 $2" = "auth logout" ] && { [ -e "$folder/stuck" ] && { echo "Keychain locked" >&2; exit 1; }; rm -f "$folder/signed-in"; exit 0; }
printf '\\033[1mOpening browser to sign in\\033[0m\\n'
echo "If the browser didn't open, visit:"
echo "https://claude.ai/oauth/authorize?code=true"
printf "Paste code here if prompted > "
read code
[ "$code" = "good" ] && { touch "$folder/signed-in"; echo "Login successful."; exit 0; }
echo "OAuth error: invalid code"
exit 1`,
  );
  const codex = standIn(
    'codex',
    `echo "Starting local login server on http://localhost:1455."
echo "https://auth.openai.com/oauth/authorize?state=1"
exec sleep 30`,
  );

  const programs = (over: Partial<SignInPrograms> = {}): SignInPrograms => ({
    claude: {
      path: () => Promise.resolve(claude),
      env: { PATH: process.env['PATH'], CLAUDE_CODE_OAUTH_TOKEN: 'inherited' },
    },
    codex: { path: () => Promise.resolve(codex), env: {} },
    ...over,
  });

  const work: AddedConnection = {
    id: 'claude-0a1b2c3d',
    harness: 'claude',
    name: 'Work',
    folder: join(dir, 'work'),
    own: true,
  };

  function start(
    over: { programs?: SignInPrograms; timeoutMs?: number } = {},
  ): { events: SignIn[]; until: (state: SignIn['state']) => Promise<SignIn> } {
    const events: SignIn[] = [];
    const waiting: (() => void)[] = [];
    signIns?.close();
    signIns = new SignIns({
      programs: over.programs ?? programs(),
      connections: { find: (id) => (id === work.id ? work : undefined) },
      emit: (signIn) => {
        events.push(signIn);
        for (const wake of waiting.splice(0)) wake();
      },
      ...(over.timeoutMs === undefined ? {} : { timeoutMs: over.timeoutMs }),
    });
    const until = async (state: SignIn['state']): Promise<SignIn> => {
      for (;;) {
        const found = events.find(
          (event) =>
            event.state === state && (state !== 'waiting' || event.url),
        );
        if (found) return found;
        await new Promise<void>((wake) => waiting.push(wake));
      }
    };
    return { events, until };
  }

  it('runs Claude Code’s own sign-in, shows its page and passes a code on', async () => {
    const { until } = start();
    const started = await signIns!.start('claude');
    expect(started).toMatchObject({
      id: 'claude',
      state: 'waiting',
      takesCode: true,
    });
    // A second press shows the same sign-in.
    expect(await signIns!.start('claude')).toBe(started);
    const waiting = await until('waiting');
    expect(waiting.url).toBe('https://claude.ai/oauth/authorize?code=true');
    expect(waiting.text).toContain('Opening browser to sign in\n');
    expect(waiting.text).not.toContain('\u001b');
    signIns!.code('claude', 'good');
    const done = await until('done');
    expect(done.text).toContain('Login successful.');
    expect(readFileSync(join(dir, 'default', 'started'), 'utf8')).toBe(
      'auth login --claudeai token=inherited\n',
    );
    // Ended: a code has nowhere to go.
    expect(() => signIns!.code('claude', 'late')).toThrow(/ended/);
  });

  it('signs an added connection in its own folder, without an inherited token', async () => {
    const { until } = start();
    await signIns!.start(work.id);
    await until('waiting');
    signIns!.code(work.id, 'wrong');
    const failed = await until('failed');
    expect(failed.text).toContain('OAuth error: invalid code');
    expect(readFileSync(join(work.folder, 'started'), 'utf8')).toBe(
      'auth login --claudeai token=none\n',
    );
  });

  it('stops a sign-in on request, after a time limit, and on close', async () => {
    const first = start();
    const codexStarted = await signIns!.start('codex');
    expect(codexStarted.takesCode).toBe(false);
    await first.until('waiting');
    signIns!.stop('codex');
    expect(await first.until('stopped')).toMatchObject({
      text: expect.stringContaining('Sign-in stopped.') as unknown,
    });
    expect(() => signIns!.code('codex', 'x')).toThrow(/ended/);

    const timed = start({ timeoutMs: 300 });
    await signIns!.start('codex');
    expect((await timed.until('stopped')).text).toContain('10 minutes');

    const closing = start();
    await signIns!.start('codex');
    await closing.until('waiting');
    signIns!.close();
    expect((await closing.until('stopped')).text).toContain('as it closed');
  });

  it('says stopped once, so a sign-in started right after is not overwritten', async () => {
    const { events, until } = start();
    await signIns!.start('codex');
    await until('waiting');
    signIns!.stop('codex');
    expect(events.at(-1)?.state).toBe('stopped');
    const again = await signIns!.start('codex');
    expect(again.state).toBe('waiting');
    // Give the stopped tool time to end: it must not speak again.
    await new Promise((r) => setTimeout(r, 300));
    const after = events.slice(
      events.lastIndexOf(events.find((e) => e.state === 'stopped')!) + 1,
    );
    expect(after.every((e) => e.state === 'waiting')).toBe(true);
    expect(events.filter((e) => e.state === 'stopped')).toHaveLength(1);
  });

  it('refuses tools it cannot sign in, removed connections and missing tools', async () => {
    start({
      programs: programs({
        codex: { path: () => Promise.resolve(undefined), env: {} },
      }),
    });
    await expect(signIns!.start('gemini')).rejects.toThrow(
      /can't sign Gemini CLI in/,
    );
    await expect(signIns!.start('claude-99999999')).rejects.toThrow(/removed/);
    await expect(signIns!.start('codex')).rejects.toThrow(/not installed/);
  });

  it('signs out with the tool’s own command, and says why it failed', async () => {
    mkdirSync(work.folder, { recursive: true });
    writeFileSync(join(work.folder, 'signed-in'), '');
    start();
    await signIns!.signOut(work.id);
    expect(readFileSync(join(work.folder, 'started'), 'utf8')).toBe(
      'auth logout token=none\n',
    );
    writeFileSync(join(work.folder, 'stuck'), '');
    await expect(signIns!.signOut(work.id)).rejects.toThrow(
      'Claude Code could not sign out: Keychain locked',
    );
  });

  it('gives up on a sign-out that hangs', async () => {
    const hangs = standIn('hangs', 'exec sleep 30');
    expect(await runSignOut(hangs, [], {}, 200)).toBe(
      'it did not answer in time.',
    );
  });
});
