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
      name: 'domain-types-are-pure',
      severity: 'error',
      from: { path: '(^|/)domain/' },
      to: {
        path: '(^|/)(node_modules|application|infrastructure|adapters)/|^node:',
      },
    },
    {
      name: 'application-no-adapters',
      severity: 'error',
      from: { path: '(^|/)application/' },
      to: {
        path: '(^|/)(infrastructure|adapters)/|node_modules/(electron|react|.*sqlite.*|.*orm.*)(/|$)|^node:',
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
