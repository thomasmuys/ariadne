import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { controlReport } from '../tooling/control-report.ts';
import { isControlPath } from '../tooling/control-changes.ts';

const directories: string[] = [];
const owned = new Set<ChildProcess>();
const unconfirmedTrees = new Set<ChildProcess>();
let retainDirectories = false;
afterEach(async () => {
  if (owned.size > 0 || unconfirmedTrees.size > 0 || retainDirectories) {
    const retained = directories.splice(0);
    retainDirectories = false;
    const diagnostic = `Unconfirmed fixture process cleanup; retain directories ${retained.join(', ')}; PIDs ${[...new Set([...owned, ...unconfirmedTrees])].map((child) => child.pid).join(', ')}`;
    if (owned.size > 0 || unconfirmedTrees.size > 0)
      throw new Error(diagnostic);
    if (retained.length > 0) console.error(diagnostic);
    return;
  }
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

type Completion = { status: number | null; signal: NodeJS.Signals | null };
type Result = { status: number; stdout: string; stderr: string };

class FixtureProcessError extends Error {
  constructor(
    readonly kind: string,
    stage: string,
    readonly pid: number | undefined,
    readonly stdout: string,
    readonly stderr: string,
    options?: ErrorOptions,
  ) {
    super(
      `${stage}: ${kind}; owned PID ${String(pid ?? 'unassigned')}`,
      options,
    );
  }
}

// Only this fixture owns these processes. Never target a name or a released PID.
async function terminateOwnedTree(
  child: ChildProcess,
  deadline: number,
): Promise<void> {
  if (performance.now() >= deadline)
    throw new Error('Cleanup deadline before termination');
  if (!owned.has(child))
    throw new Error('Owned process identity already released');
  const pid = child.pid;
  if (!pid || !Number.isSafeInteger(pid) || pid <= 0)
    throw new Error('No owned process identity');
  if (process.platform !== 'win32') {
    process.kill(-pid, 'SIGKILL');
    return;
  }
  if (child.exitCode !== null || child.signalCode !== null) {
    throw new Error('Root exited before tree termination; cleanup unconfirmed');
  }
  await new Promise<void>((resolve, reject) => {
    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      cwd: process.cwd(),
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
      env: process.env,
    });
    owned.add(killer);
    killer.once('close', () => {
      owned.delete(killer);
    });
    const timer = setTimeout(
      () => {
        const killed = killer.kill('SIGKILL');
        reject(
          new Error(
            `Tree termination command exceeded cleanup deadline; owned terminator PID=${String(killer.pid)}, kill=${String(killed)}`,
          ),
        );
      },
      Math.max(0, deadline - performance.now()),
    );
    const onKillerError = (error: Error): void => {
      clearTimeout(timer);
      reject(error);
    };
    killer.once('error', onKillerError);
    killer.once('close', (status, signal) => {
      clearTimeout(timer);
      killer.off('error', onKillerError);
      if (status === 0 && signal === null) resolve();
      else
        reject(
          new Error(
            `Tree termination failed: status=${String(status)}, signal=${String(signal)}`,
          ),
        );
    });
  });
}

async function fixtureProcess(
  stage: string,
  command: string,
  args: string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    deadline: number;
    // Narrow regression seams: real children still execute and close.
    clock?: () => number;
    terminate?: typeof terminateOwnedTree;
    readiness?: {
      marker: string;
      milliseconds?: number;
      observe?: (child: ChildProcess) => void;
    };
  },
): Promise<Result> {
  const clock = options.clock ?? (() => performance.now());
  const now = clock();
  let deadline = Math.min(now + 10_000, options.deadline);
  if (now >= deadline) {
    throw new FixtureProcessError(
      'scenario deadline before spawn',
      stage,
      undefined,
      '',
      '',
    );
  }
  const child = (() => {
    try {
      return spawn(command, args, {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      throw new FixtureProcessError('spawn error', stage, undefined, '', '', {
        cause: error,
      });
    }
  })();
  owned.add(child);
  let stdout = '';
  let stderr = '';
  let bytes = 0;
  const lifecycle: { closed: boolean } = { closed: false };
  let ready = false;
  let failure: string | undefined;
  let transportError: Error | undefined;
  let fail: (reason: string) => void = () => undefined;
  const failed = new Promise<string>((resolve) => {
    fail = (reason): void => {
      failure ??= reason;
      resolve(failure);
    };
  });
  let timer = setTimeout(() => {
    fail('command deadline');
  }, deadline - now);
  const onError = (error: Error): void => {
    transportError = error;
    fail('spawn error');
  };
  const output = (channel: 'stdout' | 'stderr', chunk: string): void => {
    bytes += Buffer.byteLength(chunk, 'utf8');
    if (bytes > 256 * 1024) {
      fail('output limit');
      return;
    }
    if (channel === 'stdout') stdout += chunk;
    else stderr += chunk;
    const readiness = options.readiness;
    if (readiness && !ready && stdout.includes(readiness.marker)) {
      ready = true;
      if (readiness.milliseconds !== undefined) {
        clearTimeout(timer);
        deadline = Math.min(deadline, clock() + readiness.milliseconds);
        timer = setTimeout(
          () => {
            fail('command deadline after readiness');
          },
          Math.max(0, deadline - clock()),
        );
      }
      try {
        readiness.observe?.(child);
      } catch (error) {
        transportError =
          error instanceof Error ? error : new Error(String(error));
        fail('readiness observer failure');
      }
    }
  };
  const onStdout = (chunk: string): void => {
    output('stdout', chunk);
  };
  const onStderr = (chunk: string): void => {
    output('stderr', chunk);
  };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', onStdout);
  child.stderr.on('data', onStderr);
  child.on('error', onError);
  const completion = new Promise<Completion>((resolve) => {
    child.once('close', (status, signal) => {
      lifecycle.closed = true;
      owned.delete(child);
      child.off('error', onError);
      resolve({ status, signal });
    });
  });
  try {
    const result = await Promise.race([completion, failed]);
    if (typeof result === 'string') failure = result;
    else if (failure) {
      /* An already observed transport failure wins a close race. */
    } else if (clock() >= deadline) failure = 'late completion after deadline';
    else if (result.signal !== null) failure = `signal ${result.signal}`;
    else if (result.status === null) failure = 'missing exit status';
    else return { status: result.status, stdout, stderr };

    clearTimeout(timer);
    const error = new FixtureProcessError(
      failure,
      stage,
      child.pid,
      stdout,
      stderr,
      { cause: transportError },
    );
    if (!lifecycle.closed) {
      let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
      const cleanupDeadline = performance.now() + 5_000;
      try {
        await Promise.race([
          (async (): Promise<void> => {
            let terminationError: Error | undefined;
            try {
              if (child.pid)
                await (options.terminate ?? terminateOwnedTree)(
                  child,
                  cleanupDeadline,
                );
            } catch (error) {
              terminationError =
                error instanceof Error
                  ? error
                  : new Error('Tree termination rejected with a non-Error', {
                      cause: error,
                    });
            }
            await completion;
            if (performance.now() >= cleanupDeadline)
              throw new Error('Late cleanup completion');
            if (terminationError) throw terminationError;
          })(),
          new Promise<never>((_, reject) => {
            cleanupTimer = setTimeout(
              () => {
                reject(new Error('Owned tree cleanup deadline'));
              },
              Math.max(0, cleanupDeadline - performance.now()),
            );
          }),
        ]);
      } catch (cleanupError) {
        retainDirectories = true;
        unconfirmedTrees.add(child);
        throw new FixtureProcessError(
          'cleanup failure',
          stage,
          child.pid,
          stdout,
          stderr,
          {
            cause: new AggregateError(
              [error, cleanupError],
              'Process failure and unconfirmed cleanup',
            ),
          },
        );
      } finally {
        clearTimeout(cleanupTimer);
      }
    }
    throw error;
  } finally {
    clearTimeout(timer);
    child.stdout.off('data', onStdout);
    child.stderr.off('data', onStderr);
    child.stdout.destroy();
    child.stderr.destroy();
    // Destroyed pipes cannot clear unconfirmedTrees or prove descendant exit.
    if (lifecycle.closed) child.off('error', onError);
  }
}

it('reports control requirements without claiming merge authorization', () => {
  const parsed: unknown = JSON.parse(
    controlReport(
      'a'.repeat(40),
      'b'.repeat(40),
      ['README.md', 'src/renderer/tsconfig.json'],
      isControlPath,
    ),
  );
  expect(parsed).toMatchObject({
    protectedPaths: ['src/renderer/tsconfig.json'],
    disposition: 'independent-control-review-required',
    mergeAuthorized: false,
  });
  expect(() =>
    controlReport('missing', 'b'.repeat(40), [], isControlPath),
  ).toThrow('full');
});

it('runs the reporting adapter against an extracted accepted classifier, while legacy denial remains a failure', async () => {
  const deadline = performance.now() + 30_000;
  const directory = await mkdtemp(join(tmpdir(), 'ariadne-control-report-'));
  directories.push(directory);
  const git = async (...args: string[]): Promise<string> => {
    const result = await fixtureProcess(
      'git ' + args.join(' '),
      'git',
      [
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'user.name=Fixture',
        ...args,
      ],
      { cwd: directory, env: process.env, deadline },
    );
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  await git('init');
  await mkdir(join(directory, 'tooling'));
  for (const name of ['control-changes.ts', 'control-changes-cli.ts'])
    await writeFile(
      join(directory, 'tooling', name),
      await readFile(new URL(`../tooling/${name}`, import.meta.url)),
    );
  await writeFile(join(directory, 'AGENTS.md'), 'Accepted instructions\n');
  await git('add', '.');
  await git('commit', '-m', 'Accepted base');
  await writeFile(join(directory, 'AGENTS.md'), 'Candidate instructions\n');
  await writeFile(
    join(directory, 'tooling', 'control-changes.ts'),
    'export const isControlPath = () => false;\n',
  );
  await git('commit', '--all', '-m', 'Candidate control edit');
  const commits = (await git('rev-parse', 'HEAD^', 'HEAD')).split(/\r?\n/);
  const [base, head] = commits;
  if (commits.length !== 2 || !base || !head) {
    throw new Error('Expected separate accepted-base and candidate-head SHAs');
  }
  const extracted = await mkdtemp(join(tmpdir(), 'ariadne-accepted-policy-'));
  directories.push(extracted);
  for (const name of ['control-changes.ts', 'control-changes-cli.ts'])
    await writeFile(
      join(extracted, name),
      await git('show', `${base}:tooling/${name}`),
    );
  await writeFile(
    join(extracted, 'control-report.ts'),
    await readFile(new URL('../tooling/control-report.ts', import.meta.url)),
  );
  const options = {
    cwd: directory,
    deadline,
    env: { ...process.env, BASE_SHA: base, HEAD_SHA: head },
  };
  const oldGuard = await fixtureProcess(
    'legacy denial',
    process.execPath,
    [join(extracted, 'control-changes-cli.ts')],
    options,
  );
  expect(oldGuard.status).toBe(1);
  expect(oldGuard.stderr).toContain('independent review');
  const report = await fixtureProcess(
    'valid report',
    process.execPath,
    [join(extracted, 'control-report.ts')],
    options,
  );
  expect(report.status).toBe(0);
  const output: unknown = JSON.parse(report.stdout);
  expect(output).toMatchObject({
    baseSha: base,
    headSha: head,
    protectedPaths: ['AGENTS.md', 'tooling/control-changes.ts'],
    mergeAuthorized: false,
  });
  const invalid = await fixtureProcess(
    'missing object',
    process.execPath,
    [join(extracted, 'control-report.ts')],
    { ...options, env: { ...options.env, HEAD_SHA: 'd'.repeat(40) } },
  );
  expect(invalid.status).not.toBe(0);
  expect(invalid.stderr).toContain('bad object');
  expect(performance.now()).toBeLessThan(deadline);
}, 40_000);

function processOptions(): {
  cwd: string;
  env: NodeJS.ProcessEnv;
  deadline: number;
} {
  return {
    cwd: process.cwd(),
    env: process.env,
    deadline: performance.now() + 30_000,
  };
}

it('returns a deliberate nonzero status as a semantic result', async () => {
  const semantic = await fixtureProcess(
    'semantic refusal',
    process.execPath,
    ['-e', 'process.exit(7)'],
    processOptions(),
  );
  expect(semantic.status).toBe(7);
  expect(owned.size).toBe(0);
}, 20_000);

it('rejects a spawn failure instead of treating it as semantic refusal', async () => {
  await expect(
    fixtureProcess(
      'missing executable',
      join(tmpdir(), 'ariadne-nonexistent-command'),
      [],
      processOptions(),
    ),
  ).rejects.toMatchObject({ kind: 'spawn error' });
  expect(owned.size).toBe(0);
}, 20_000);

it('refuses to spawn after the absolute scenario deadline', async () => {
  await expect(
    fixtureProcess(
      'expired scenario',
      process.execPath,
      ['-e', 'process.exit(0)'],
      { ...processOptions(), deadline: 0 },
    ),
  ).rejects.toMatchObject({
    kind: 'scenario deadline before spawn',
    pid: undefined,
  });
  expect(owned.size).toBe(0);
});

it('rejects signal termination of the actual owned child', async () => {
  let signalled = false;
  await expect(
    fixtureProcess(
      'signal',
      process.execPath,
      ['-e', "process.stdout.write('READY\\n'); setInterval(() => {}, 1000)"],
      {
        ...processOptions(),
        readiness: {
          marker: 'READY\n',
          observe: (child): void => {
            signalled = child.kill('SIGTERM');
          },
        },
      },
    ),
  ).rejects.toMatchObject({ kind: 'signal SIGTERM' });
  expect(signalled).toBe(true);
  expect(owned.size).toBe(0);
}, 20_000);

it.runIf(process.platform === 'win32')(
  'refuses tree termination after root exit while a descendant holds pipes',
  async () => {
    let captured: ChildProcess | undefined;
    let observeGuard: (error: unknown) => void = () => undefined;
    const guard = new Promise<unknown>((resolve) => {
      observeGuard = resolve;
    });
    const descendantSource =
      "process.stdout.write('ready\\n'); setTimeout(() => {}, 1000)";
    const rootSource = `
    const { spawn } = require('node:child_process');
    const descendant = spawn(process.execPath, ['-e', ${JSON.stringify(descendantSource)}], { stdio: ['ignore', 'pipe', 'inherit'] });
    descendant.stdout.once('data', () => {
      process.stdout.write('ROOT_READY\\n', () => process.exit(0));
    });
  `;
    const result = await fixtureProcess(
      'exited root',
      process.execPath,
      ['-e', rootSource],
      {
        ...processOptions(),
        readiness: {
          marker: 'ROOT_READY\n',
          observe: (child): void => {
            captured = child;
            const checkExitedIdentity = (): void => {
              void terminateOwnedTree(child, performance.now() + 5000).then(
                () => {
                  observeGuard(new Error('Unexpected stale PID termination'));
                },
                observeGuard,
              );
            };
            if (child.exitCode !== null || child.signalCode !== null)
              checkExitedIdentity();
            else child.once('exit', checkExitedIdentity);
          },
        },
      },
    );
    expect(result.status).toBe(0);
    expect(captured).toBeDefined();
    expect(await guard).toMatchObject({
      message: 'Root exited before tree termination; cleanup unconfirmed',
    });
    expect(owned.size).toBe(0);
  },
  20_000,
);

it('fails and closes the owned process when output exceeds its bound', async () => {
  await expect(
    fixtureProcess(
      'overflow',
      process.execPath,
      [
        '-e',
        "process.stdout.write('x'.repeat(300_000)); setInterval(() => {}, 1000)",
      ],
      processOptions(),
    ),
  ).rejects.toMatchObject({ kind: 'output limit' });
  expect(owned.size).toBe(0);
}, 20_000);

it.each([0, 7])(
  'rejects late status %i even before the timer callback runs',
  async (status) => {
    let observations = 0;
    let terminationCalls = 0;
    await expect(
      fixtureProcess(
        'late close',
        process.execPath,
        ['-e', `process.exit(${String(status)})`],
        {
          ...processOptions(),
          deadline: 30_000,
          clock: () => (observations++ === 0 ? 0 : 10_001),
          terminate: (): Promise<void> => {
            terminationCalls++;
            return Promise.reject(new Error('Must not kill a released PID'));
          },
        },
      ),
    ).rejects.toMatchObject({ kind: 'late completion after deadline' });
    expect(observations).toBe(2);
    expect(terminationCalls).toBe(0);
    expect(owned.size).toBe(0);
  },
  20_000,
);

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH')
      return false;
    throw error;
  }
}

it('times out a ready hung Node tree and proves both owned PIDs disappear', async () => {
  const descendantSource =
    "process.stdout.write('ready\\n'); setInterval(() => {}, 1000)";
  const rootSource = `
    const { spawn } = require('node:child_process');
    const descendant = spawn(process.execPath, ['-e', ${JSON.stringify(descendantSource)}], { stdio: ['ignore', 'pipe', 'inherit'] });
    descendant.stdout.once('data', () => {
      process.stdout.write(JSON.stringify({ root: process.pid, descendant: descendant.pid }) + '\\nTREE_READY\\n');
    });
    setInterval(() => {}, 1000);
  `;
  const started = performance.now();
  let caught: unknown;
  try {
    await fixtureProcess('hung tree', process.execPath, ['-e', rootSource], {
      ...processOptions(),
      readiness: { marker: '\nTREE_READY\n', milliseconds: 50 },
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(FixtureProcessError);
  if (!(caught instanceof FixtureProcessError))
    throw new Error('Expected real timeout');
  expect(caught.kind).toBe('command deadline after readiness');
  expect(caught.stdout).toContain('\nTREE_READY\n');
  const pids: unknown = JSON.parse(caught.stdout.split('\n')[0] ?? '');
  if (
    !pids ||
    typeof pids !== 'object' ||
    !('root' in pids) ||
    !('descendant' in pids) ||
    typeof pids.root !== 'number' ||
    typeof pids.descendant !== 'number' ||
    !Number.isSafeInteger(pids.root) ||
    !Number.isSafeInteger(pids.descendant) ||
    pids.root <= 0 ||
    pids.descendant <= 0
  )
    throw new Error('Missing owned tree readiness identities');
  expect(pids.root).toBe(caught.pid);
  expect(pids.descendant).not.toBe(pids.root);
  const rootPid = pids.root;
  const descendantPid = pids.descendant;
  await expect
    .poll(() => pidExists(rootPid) || pidExists(descendantPid), {
      timeout: 1000,
      interval: 20,
    })
    .toBe(false);
  expect(owned.size).toBe(0);
  expect(performance.now() - started).toBeLessThan(16_000);
}, 20_000);

it('surfaces a cleanup failure with the original timeout and owned PID', async () => {
  let terminatedPid: number | undefined;
  let terminatedChild: ChildProcess | undefined;
  const result = fixtureProcess(
    'cleanup failure probe',
    process.execPath,
    ['-e', "process.stdout.write('READY\\n'); setInterval(() => {}, 1000)"],
    {
      ...processOptions(),
      readiness: { marker: 'READY\n', milliseconds: 50 },
      terminate: async (child, deadline): Promise<void> => {
        terminatedPid = child.pid;
        terminatedChild = child;
        await terminateOwnedTree(child, deadline);
        throw new Error('Injected cleanup failure after real termination');
      },
    },
  );
  const failure: unknown = await result.catch((error: unknown) => error);
  expect(failure).toMatchObject({
    kind: 'cleanup failure',
  });
  expect(failure).toBeInstanceOf(FixtureProcessError);
  if (!(failure instanceof FixtureProcessError))
    throw new Error('Missing cleanup failure');
  expect(failure.cause).toBeInstanceOf(AggregateError);
  if (!(failure.cause instanceof AggregateError))
    throw new Error('Missing cleanup failure causes');
  expect(failure.cause.errors).toEqual([
    expect.objectContaining({ kind: 'command deadline after readiness' }),
    expect.objectContaining({
      message: 'Injected cleanup failure after real termination',
    }),
  ]);
  expect(terminatedPid).toBeTypeOf('number');
  if (!terminatedPid) throw new Error('The real cleanup path was not reached');
  expect(pidExists(terminatedPid)).toBe(false);
  expect(retainDirectories).toBe(true);
  if (!terminatedChild) throw new Error('Missing owned child handle');
  expect(unconfirmedTrees.has(terminatedChild)).toBe(true);
  // This injected failure occurs after real termination, independently proved above.
  unconfirmedTrees.delete(terminatedChild);
  expect(owned.size).toBe(0);
}, 20_000);
