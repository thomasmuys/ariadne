import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';

function fixture(run: (root: string) => void) {
  const parent = resolve('.quality-tmp');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, 'typescript-'));
  if (dirname(root) !== parent) throw new Error('Unexpected fixture directory');
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function write(root: string, file: string, content: string) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function execute(binary: string, args: string[]) {
  const result = spawnSync(process.execPath, [binary, ...args], {
    encoding: 'utf8',
    timeout: 45000,
    env: { ...process.env, NO_COLOR: '1' },
  });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Process interrupted: ${result.signal}`);
  return { status: result.status, output: result.stdout + result.stderr };
}

function copyCompilerConfigurations(root: string, boundary: string) {
  const configDirectory = join(root, 'src', boundary);
  mkdirSync(configDirectory, { recursive: true });
  // Preserve the production includes, excludes and relative inheritance exactly.
  // A files override would hide a missing production source-extension pattern.
  cpSync('tsconfig.base.json', join(root, 'tsconfig.base.json'));
  cpSync('tsconfig.json', join(root, 'tsconfig.json'));
  cpSync(
    `src/${boundary}/tsconfig.json`,
    join(configDirectory, 'tsconfig.json'),
  );
  return configDirectory;
}

function compile(
  root: string,
  boundary: string,
  source: string,
  extension = 'ts',
) {
  const configDirectory = copyCompilerConfigurations(root, boundary);
  write(root, `src/${boundary}/sample.${extension}`, source);
  return execute('node_modules/typescript/bin/tsc', [
    '--project',
    join(configDirectory, 'tsconfig.json'),
  ]);
}

it.each([
  ['renderer', 'process.cwd()', 'TS2591'],
  ['service', 'document.title', 'TS2584'],
  ['contracts', 'document.title', 'TS2584'],
])(
  '%s discovers TSX source and checks its own environment',
  (boundary, value, diagnostic) => {
    fixture((root) => {
      // The valid .ts input prevents a missing .tsx include from merely producing
      // a no-input error: the old configs compile this fixture successfully.
      write(
        root,
        `src/${boundary}/included.ts`,
        'export const value: string = "included";',
      );
      const result = compile(
        root,
        boundary,
        `export const title: string = ${value};`,
        'tsx',
      );
      expect(result.status, result.output).toBeGreaterThan(0);
      expect(result.output).toContain('sample.tsx');
      expect(result.output).toContain(diagnostic);
      const aggregate = execute('node_modules/typescript/bin/tsc', [
        '--project',
        join(root, 'tsconfig.json'),
      ]);
      expect(aggregate.status, aggregate.output).toBe(0);
    });
  },
);

it.each(['renderer', 'service', 'contracts', 'desktop', 'preload'])(
  '%s leaves TS and TSX test files to the root compiler',
  (boundary) => {
    fixture((root) => {
      for (const extension of ['ts', 'tsx']) {
        write(
          root,
          `src/${boundary}/invalid-${extension}.test.${extension}`,
          'export const value: string = 1;',
        );
      }
      const production = compile(
        root,
        boundary,
        'export const value: string = "valid";',
      );
      expect(production.status, production.output).toBe(0);
      const aggregate = execute('node_modules/typescript/bin/tsc', [
        '--project',
        join(root, 'tsconfig.json'),
      ]);
      expect(aggregate.status, aggregate.output).toBeGreaterThan(0);
      expect(aggregate.output).toContain('invalid-ts.test.ts(');
      expect(aggregate.output).toContain('invalid-tsx.test.tsx(');
      expect(aggregate.output).toContain('TS2322');
    });
  },
);
it.each([
  [
    'renderer',
    'export const title: string = document.title; export const items: NodeListOf<Element> = document.querySelectorAll("div");',
  ],
  ['service', 'export const platform: NodeJS.Platform = process.platform;'],
  [
    'contracts',
    'export interface Result { readonly revision: string; } export const values: ReadonlyArray<string> = [];',
  ],
])('%s compiles its supported environment', (boundary, source) => {
  fixture((root) => {
    const result = compile(root, boundary, source);
    expect(result.status, result.output).toBe(0);
  });
});

it.each([
  ['renderer', 'export const node = process.cwd();', 'TS2591'],
  ['service', 'export const browser = document.title;', 'TS2584'],
  [
    'contracts',
    'export const node = process.cwd(); export const browser = document.title;',
    'TS2591',
  ],
  ['renderer', 'describe("test", () => {});', 'TS2593'],
  ['service', 'describe("test", () => {});', 'TS2593'],
  ['contracts', 'describe("test", () => {});', 'TS2593'],
])('%s rejects unintended globals: %s', (boundary, source, diagnostic) => {
  fixture((root) => {
    const result = compile(root, boundary, source);
    expect(result.status, result.output).toBeGreaterThan(0);
    expect(result.output).toContain(diagnostic);
    if (boundary === 'contracts' && source.includes('document'))
      expect(result.output).toContain('TS2584');
  });
});

it.each(['renderer', 'service', 'contracts', 'desktop', 'preload'])(
  '%s retains strict compiler protections',
  (boundary) => {
    fixture((root) => {
      const result = compile(
        root,
        boundary,
        `
      export const nullValue: string = null;
      export function identity(value) { return value; }
      export const first: string = ([] as string[])[0];
      export const optional: { value?: string } = { value: undefined };
    `,
      );
      expect(result.status, result.output).toBeGreaterThan(0);
      for (const diagnostic of ['TS2322', 'TS7006', 'TS2375'])
        expect(result.output).toContain(diagnostic);
      expect(result.output).toContain(
        "Type 'string | undefined' is not assignable to type 'string'",
      );
    });
  },
);

function cruise(root: string) {
  return execute('node_modules/dependency-cruiser/bin/dependency-cruiser.mjs', [
    '--config',
    'dependency-cruiser.config.cjs',
    join(root, 'src'),
  ]);
}

it('allows public shared contracts, same-package internals, and service Node imports', () => {
  fixture((root) => {
    write(
      root,
      'src/contracts/internal.ts',
      'export interface Version { readonly value: string; }',
    );
    write(
      root,
      'src/contracts/index.ts',
      'export type { Version } from "./internal.ts";',
    );
    write(
      root,
      'src/renderer/view.ts',
      'export type { Version } from "../contracts/index.ts";',
    );
    write(
      root,
      'src/renderer/index.ts',
      'export type { Version } from "./view.ts";',
    );
    write(
      root,
      'src/service/index.ts',
      'export type { Version } from "../contracts/index.ts"; export { platform } from "node:os";',
    );
    const result = cruise(root);
    expect(result.status, result.output).toBe(0);
  });
});

it.each([
  ['renderer', 'service/index.ts', 'renderer-dependencies'],
  ['renderer', 'desktop/index.ts', 'renderer-dependencies'],
  ['renderer', 'preload/index.ts', 'renderer-dependencies'],
  ['service', 'desktop/index.ts', 'service-dependencies'],
  ['contracts', 'desktop/index.ts', 'contracts-dependencies'],
  ['preload', 'desktop/index.ts', 'preload-dependencies'],
  ['preload', 'service/index.ts', 'preload-dependencies'],
  ['desktop', 'renderer/index.ts', 'desktop-dependencies'],
  ['desktop', 'preload/index.ts', 'desktop-dependencies'],
  ['service', 'renderer/index.ts', 'service-dependencies'],
  ['contracts', 'service/index.ts', 'contracts-dependencies'],
  ['contracts', 'renderer/index.ts', 'contracts-dependencies'],
  ['renderer', 'contracts/internal.ts', 'public-source-entrypoints'],
  ['service', 'contracts/internal.ts', 'public-source-entrypoints'],
])(
  'rejects %s importing %s, including type-only imports',
  (boundary, target, rule) => {
    fixture((root) => {
      write(
        root,
        `src/${target}`,
        'export interface Value { readonly text: string; }',
      );
      write(
        root,
        `src/${boundary}/index.ts`,
        `export type { Value } from "../${target}";`,
      );
      const result = cruise(root);
      expect(result.status, result.output).toBeGreaterThan(0);
      expect(result.output).toContain(rule);
    });
  },
);

it.each([
  ['renderer', 'node:fs', 'renderer-no-node-core'],
  ['renderer', 'electron', 'renderer-no-electron'],
  ['preload', 'node:fs', 'preload-dependencies'],
  ['renderer', 'fs', 'renderer-no-node-core'],
  ['contracts', 'node:fs', 'contracts-dependencies'],
  ['contracts', 'vitest', 'contracts-dependencies'],
])('rejects %s platform dependency %s', (boundary, dependency, rule) => {
  fixture((root) => {
    write(
      root,
      `src/${boundary}/index.ts`,
      `export type * from "${dependency}";`,
    );
    const result = cruise(root);
    expect(result.status, result.output).toBeGreaterThan(0);
    expect(result.output).toContain(rule);
  });
});

it.each([
  [
    'service/consumer.ts',
    'modules/content/domain/identity.ts',
    'content-internals-private',
  ],
  [
    'service/consumer.ts',
    'modules/content/infrastructure/index.ts',
    'content-infrastructure-composition-only',
  ],
  [
    'service/consumer.ts',
    'modules/relationships/application/neighborhood.ts',
    'relationships-internals-private',
  ],
  [
    'service/consumer.ts',
    'modules/relationships/infrastructure/index.ts',
    'relationships-infrastructure-composition-only',
  ],
])(
  'protects module ownership from %s importing %s',
  (consumer, target, rule) => {
    fixture((root) => {
      write(
        root,
        `src/service/${target}`,
        'export interface Value { readonly text: string; }',
      );
      write(
        root,
        `src/${consumer}`,
        `export type { Value } from "./${target}";`,
      );
      const result = cruise(root);
      expect(result.status, result.output).toBeGreaterThan(0);
      expect(result.output).toContain(rule);
    });
  },
);

it('allows the content contract and composition-owned persistence entrypoint', () => {
  fixture((root) => {
    write(
      root,
      'src/service/modules/content/domain/identity.ts',
      'export interface ItemId { readonly value: string; }',
    );
    write(
      root,
      'src/service/modules/content/index.ts',
      'export type { ItemId } from "./domain/identity.ts";',
    );
    write(
      root,
      'src/service/modules/content/infrastructure/index.ts',
      'export const reader = 1;',
    );
    write(
      root,
      'src/service/consumer.ts',
      'export type { ItemId } from "./modules/content/index.ts";',
    );
    write(
      root,
      'src/service/index.ts',
      'export { reader } from "./modules/content/infrastructure/index.ts";',
    );
    const result = cruise(root);
    expect(result.status, result.output).toBe(0);
  });
});
