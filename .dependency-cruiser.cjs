// @ts-check
// Import rules for Ariadne, checked by `pnpm lint:imports` (part of `pnpm check`).
// The why is in docs/engineering.md ("Modules and boundaries").

// Keep in step with TESTS in eslint.config.js.
const TEST = '\\.test\\.ts$|test-setup\\.ts$|(^|/)test-fixtures/';

/**
 * Main-process files the renderer may import as values. They hold no Node or
 * Electron code (checked below), so they run in both processes.
 */
const SHARED_WITH_RENDERER =
  '^apps/desktop/src/(appearance|theme|theme-palette|oklch|update-state|update-fit|download-speed|capture-shortcut|browser-tabs/(ad-block|address|browser-state|downloads|extensions|profiles|shortcuts|site-permissions|site-rules|site-sign-in)|run-notices/seen|help/guide|day-time|notices/pause-rules)\\.ts$';

/**
 * Folders whose immediate subfolders are feature modules. A feature module's
 * root files are its interface; anything in a deeper folder is private to it.
 * `pathNot` keeps the renderer, which has its own root, out of the desktop
 * main process's features.
 */
const ROOTS = [
  { root: 'apps/host/src' },
  { root: 'apps/desktop/src/renderer' },
  { root: 'apps/desktop/src', featureNot: '(?!renderer/)' },
  { root: 'packages/editor/src' },
  { root: 'packages/database/src' },
  { root: 'packages/contracts/src' },
];

/** @param {{root: string, featureNot?: string}} r */
function featureRules({ root, featureNot = '' }) {
  const internals = `^${root}/${featureNot}[^/]+/[^/]+/`;
  const name = root.replace(/[^a-z]+/g, '-');
  return [
    {
      name: `feature-interface-${name}`,
      comment: `Code outside a feature module in ${root} may import only the module's root files, never its subfolders.`,
      severity: 'error',
      from: { pathNot: `^${root}/${featureNot}[^/]+/` },
      to: { path: internals },
    },
    {
      name: `feature-interface-across-${name}`,
      comment: `A feature module in ${root} may import another one only through its root files.`,
      severity: 'error',
      from: { path: `^${root}/${featureNot}([^/]+)/` },
      to: { path: internals, pathNot: `^${root}/$1/` },
    },
  ];
}

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment:
        'No import cycles. Break one by moving the shared part into its own module, or pass a callback.',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'contracts-is-a-leaf',
      comment:
        'Contracts are shared by every process and import no other Ariadne code.',
      severity: 'error',
      from: { path: '^packages/contracts/' },
      to: { path: '^(apps/|packages/(?!contracts/))' },
    },
    {
      name: 'editor-only-uses-contracts',
      comment: 'The editor package depends on contracts only, never on an app.',
      severity: 'error',
      from: { path: '^packages/editor/' },
      to: { path: '^(apps/|packages/(?!editor/|contracts/))' },
    },
    {
      name: 'database-only-uses-contracts',
      comment:
        'The database rules are pure and shared by the host and the app: contracts only, no Node, never an app.',
      severity: 'error',
      from: { path: '^packages/database/' },
      to: { path: '^(apps/|packages/(?!database/|contracts/))' },
    },
    {
      name: 'database-has-no-node',
      severity: 'error',
      from: { path: '^packages/database/', pathNot: TEST },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'host-does-not-know-clients',
      comment:
        'The host serves every client; it never imports client code. Tests may use the editor to build documents.',
      severity: 'error',
      from: { path: '^apps/host/', pathNot: TEST },
      to: { path: '^(apps/desktop/|packages/editor/)' },
    },
    {
      name: 'clients-talk-to-the-host-over-rpc',
      comment:
        'The desktop app reaches the host only through the RPC client and contracts, never by importing host code. Tests may start a real host.',
      severity: 'error',
      from: { path: '^apps/desktop/', pathNot: TEST },
      to: { path: '^apps/host/' },
    },
    {
      name: 'main-does-not-import-renderer',
      comment:
        'The Electron main process and the renderer are separate bundles.',
      severity: 'error',
      from: { path: '^apps/desktop/src/(?!renderer/)' },
      to: { path: '^apps/desktop/src/renderer/' },
    },
    {
      name: 'renderer-uses-main-types-only',
      comment:
        'The renderer runs in the browser sandbox: from the main process it may import types, and the few shared modules that hold no Node code.',
      severity: 'error',
      from: { path: '^apps/desktop/src/renderer/', pathNot: TEST },
      to: {
        path: '^apps/desktop/src/(?!renderer/)',
        pathNot: SHARED_WITH_RENDERER,
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'shared-desktop-modules-are-pure',
      comment:
        'Modules the renderer shares with the main process import no Node, Electron or other main-process code, only each other.',
      severity: 'error',
      from: { path: SHARED_WITH_RENDERER },
      to: {
        path: '(^apps/desktop/src/|node_modules/electron/)',
        pathNot: SHARED_WITH_RENDERER,
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'shared-desktop-modules-have-no-node',
      severity: 'error',
      from: { path: SHARED_WITH_RENDERER },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'renderer-has-no-node',
      comment:
        'The renderer has no Node or Electron; it reaches the computer through the preload bridge.',
      severity: 'error',
      from: { path: '^apps/desktop/src/renderer/', pathNot: TEST },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'renderer-has-no-electron',
      severity: 'error',
      from: { path: '^apps/desktop/src/renderer/', pathNot: TEST },
      to: { path: 'node_modules/electron/' },
    },
    {
      name: 'tests-stay-out-of-code',
      comment: 'App code never imports a test file or test helper.',
      severity: 'error',
      from: { pathNot: TEST },
      to: { path: TEST },
    },
    {
      name: 'no-undeclared-dependencies',
      comment:
        'Import only packages listed in the package.json of the workspace package doing the import.',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'no-dev-dependencies-in-code',
      comment:
        'Code that ships imports runtime dependencies, not devDependencies. The desktop app is bundled, so its packages are all devDependencies.',
      severity: 'error',
      from: {
        path: '^(apps/host|packages)/src/',
        pathNot: TEST,
      },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'no-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    ...ROOTS.flatMap(featureRules),
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(node_modules|out|dist)/' },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
