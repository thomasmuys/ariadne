module.exports = {
  forbidden: [
    ...['renderer', 'service', 'contracts', 'desktop', 'preload'].map(
      (boundary) => ({
        name: `${boundary}-dependencies`,
        severity: 'error',
        from: { path: `(^|/)src/${boundary}/` },
        to: {
          pathNot:
            boundary === 'contracts'
              ? '(^|/)src/contracts/|node_modules/zod/'
              : boundary === 'desktop'
                ? '(^|/)src/(desktop|contracts|service)/|node_modules/electron/'
                : boundary === 'preload'
                  ? '(^|/)src/(preload|contracts)/|node_modules/electron/'
                  : `(^|/)src/(${boundary}|contracts)/|node_modules/`,
          ...(['service', 'desktop'].includes(boundary)
            ? { dependencyTypesNot: ['core'] }
            : {}),
        },
      }),
    ),
    {
      name: 'renderer-preload-no-database',
      severity: 'error',
      from: { path: '(^|/)src/(renderer|preload)/' },
      to: { path: 'node_modules/(better-sqlite3|drizzle-orm|node-addon-api)/' },
    },
    {
      name: 'renderer-no-node-core',
      severity: 'error',
      from: { path: '(^|/)src/renderer/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'public-source-entrypoints',
      severity: 'error',
      from: { path: '(^|/)src/([^/]+)/' },
      to: {
        path: '(^|/)src/([^/]+)/',
        pathNot: '(^|/)src/$2/|(^|/)src/[^/]+/index\\.ts$',
      },
    },
    {
      name: 'renderer-no-electron',
      severity: 'error',
      from: { path: '(^|/)src/(renderer|service)/' },
      to: { path: 'node_modules/electron/' },
    },
    {
      name: 'content-internals-private',
      severity: 'error',
      from: { path: '(^|/)src/', pathNot: '(^|/)src/service/modules/content/' },
      to: {
        path: '(^|/)src/service/modules/content/',
        pathNot:
          '(^|/)src/service/modules/content/index\\.ts$|(^|/)src/service/modules/content/infrastructure/index\\.ts$',
      },
    },
    {
      name: 'content-infrastructure-composition-only',
      severity: 'error',
      from: {
        path: '(^|/)src/',
        pathNot:
          '(^|/)src/service/(index\\.ts$|infrastructure/|modules/content/infrastructure/)',
      },
      to: { path: '(^|/)src/service/modules/content/infrastructure/' },
    },
    {
      name: 'relationships-internals-private',
      severity: 'error',
      from: {
        path: '(^|/)src/',
        pathNot: '(^|/)src/service/modules/relationships/',
      },
      to: {
        path: '(^|/)src/service/modules/relationships/',
        pathNot:
          '(^|/)src/service/modules/relationships/index\\.ts$|(^|/)src/service/modules/relationships/infrastructure/index\\.ts$',
      },
    },
    {
      name: 'relationships-infrastructure-composition-only',
      severity: 'error',
      from: {
        path: '(^|/)src/',
        pathNot:
          '(^|/)src/service/(index\\.ts$|infrastructure/|modules/relationships/infrastructure/)',
      },
      to: { path: '(^|/)src/service/modules/relationships/infrastructure/' },
    },
    {
      name: 'resources-internals-private',
      severity: 'error',
      from: {
        path: '(^|/)src/',
        pathNot: '(^|/)src/service/modules/resources/',
      },
      to: {
        path: '(^|/)src/service/modules/resources/',
        pathNot:
          '(^|/)src/service/modules/resources/index\\.ts$|(^|/)src/service/modules/resources/infrastructure/index\\.ts$',
      },
    },
    {
      name: 'resources-infrastructure-composition-only',
      severity: 'error',
      from: {
        path: '(^|/)src/',
        pathNot:
          '(^|/)src/service/(index\\.ts$|infrastructure/|modules/resources/infrastructure/)',
      },
      to: { path: '(^|/)src/service/modules/resources/infrastructure/' },
    },
    {
      name: 'worker-dispatch-through-application-service',
      severity: 'error',
      from: { path: '(^|/)src/service/worker\\.ts$' },
      to: { path: '(^|/)src/service/modules/' },
    },
    {
      name: 'application-construction-trusted-only',
      severity: 'error',
      from: {
        path: '(^|/)src/',
        pathNot:
          '(^|/)src/service/(application\\.ts$|index\\.ts$|worker\\.ts$|appearance\\.ts$|infrastructure/)',
      },
      to: { path: '(^|/)src/service/application\\.ts$' },
    },
    {
      name: 'transport-uses-public-service',
      severity: 'error',
      from: { path: '(^|/)src/(desktop|preload|renderer)/' },
      to: {
        path: '(^|/)src/service/',
        pathNot: '(^|/)src/service/index\\.ts$',
      },
    },
    { name: 'no-cycles', severity: 'error', from: {}, to: { circular: true } },
    {
      name: 'no-unresolved',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'domain-is-pure',
      severity: 'error',
      from: { path: '(^|/)domain/' },
      to: { pathNot: '(^|/)domain/', dependencyTypesNot: ['type-only'] },
    },
    {
      // Resolved paths omit the node: protocol; core classification covers both
      // import spellings and type-only dependencies without banning local fs.ts.
      name: 'no-core-in-domain-or-application',
      severity: 'error',
      from: { path: '(^|/)(domain|application)/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'domain-types-are-pure',
      severity: 'error',
      from: { path: '(^|/)domain/' },
      to: {
        path: '(^|/)(node_modules|application|infrastructure|adapters)/',
      },
    },
    {
      name: 'application-no-adapters',
      severity: 'error',
      from: { path: '(^|/)application/' },
      to: {
        path: '(^|/)(infrastructure|adapters)/|node_modules/(electron|react|.*sqlite.*|.*orm.*)(/|$)',
      },
    },
    {
      name: 'public-module-contracts',
      severity: 'error',
      from: { path: '(^|/)modules/([^/]+)/' },
      to: {
        path: '(^|/)modules/([^/]+)/',
        pathNot: '(^|/)modules/$2/|(^|/)modules/[^/]+/index\\.ts$',
      },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};
