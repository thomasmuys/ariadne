module.exports = {
  forbidden: [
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
