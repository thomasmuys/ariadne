# TypeScript foundation

Issue [#3](https://github.com/thomasmuys/ariadne/issues/3), catalogue **187**. This establishes compiler environments and internal source packages; it does not add the future React, Vite, Electron, persistence, or application features.

## Clean checkout commands

Use Node **24.19.0** (`.node-version`) and npm **12.0.2** (`packageManager`), then run from the repository root:

```text
npm ci --ignore-scripts
npm run typecheck
npm run boundaries
npm run quality
```

`package-lock.json` fixes the dependency graph. The accepted TypeScript **5.9.3** pin remains compatible with the existing typed lint tooling; no dependency upgrade is needed for this scope. Commands use local installed tools and do not fetch compiler versions dynamically. `typecheck` emits no JavaScript or declarations and requires no generated output from an earlier checkout. The renderer build now uses Vite; see [build commands and local assets](VITE.md). For desktop packaging, see [the Windows installer guide](WINDOWS-INSTALLER.md).

## Source packages

These are three internal logical packages in one npm package, not independently published artifacts or deployment units. Each has a public `index.ts` and an editor-discoverable `tsconfig.json`. Service now exports native feasibility and background operations; contracts exports the bounded desktop metadata bridge. These are not final product persistence contracts. Vite loads the renderer entrypoint.

| Source root     | Compiler environment                                         | Allowed source dependencies                     | Responsibility                                                                                                |
| --------------- | ------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `src/renderer`  | ES2023, DOM and DOM.Iterable; no automatic Node/test globals | Renderer internals, contracts public entrypoint | Presentation and calls through future validated adapters                                                      |
| `src/service`   | ES2023 and Node; no DOM/test globals                         | Service internals, contracts public entrypoint  | Application operations, domain modules, infrastructure and composition, separated by the existing layer rules |
| `src/contracts` | ES2023 only; no automatic platform/test globals              | Contracts internals only                        | Environment-neutral public types and, when needed, neutral validation/value code                              |

The import checker rejects renderer → service, service → renderer, contracts → either side or external packages, renderer → Node built-ins, and cross-package private imports. These rules apply to type-only dependencies as well. Renderer and service may consume installed dependencies appropriate to their layer; this is a source architecture check, not a runtime security sandbox. The Electron/preload environments, validated transport and runtime isolation are now established in [ELECTRON.md](ELECTRON.md). Desktop/preload checks join `typecheck`; their narrow import rules and negative fixtures join the existing checker.

Within service feature modules, use `src/service/modules/<name>/index.ts` as the public interface. Existing rules still prohibit cycles, unresolved imports, domain framework/infrastructure dependencies, and application imports of adapters/infrastructure or Node built-ins. Source packages do not authorize a UI, adapter, or infrastructure class to bypass application operations or write another module's tables.

Use explicit relative ESM imports with `.ts` extensions and `import type` / `export type` for erased contracts. Cross-package imports target `../contracts/index.ts`, never an internal file. `NodeNext` matches the accepted ESM/Node tooling and is retained until a concrete bundler requirement justifies a reviewed change. No path aliases or package manager workspace resolution need to be duplicated in future runners.

## Compiler ownership and evidence

`tsconfig.base.json` owns shared strictness: `strict`, unchecked index protection, exact optional properties, explicit overrides, fallthrough checks, unused code checks, and verbatim module syntax. All configurations inherit it. The root `tsconfig.json` checks source, tests, and tooling together with the combined environment needed by test tools; it is an additional whole-repository check, not the environment boundary. `npm run typecheck` also compiles contracts, service, and renderer separately with their narrower configurations. All three production configurations discover both `.ts` and `.tsx` source. Colocated `*.test.ts` and `*.test.tsx` files are checked by the root configuration and excluded from production configurations so importing test tools cannot inject Node globals into a renderer compilation.

`npm run verify:gates` runs the real installed compiler against copies of each production configuration, preserving their include/exclude patterns and relative inheritance. Discovery regressions prove TSX files receive the narrow environment check and both TS/TSX test files remain checked by the root compiler. It proves supported globals pass; Node, DOM, and test globals fail outside their intended environment; and nullability, implicit parameter types, indexed access, and exact optional properties retain their diagnostics. Positive and negative import examples exercise the production dependency rules, including public contracts, same-package internals, forbidden directions, private imports, and type-only Node references. Existing B01 negative checks remain in the same mandatory command.

There is no user data, durable schema, application contract, resource reference, or migration change. The empty source entrypoints do not establish an application coverage baseline. New behavior must add meaningful tests under the existing coverage policy. Introducing a deployable package later requires deciding its runtime/emit strategy and adapting import resolution and CI together; this change creates no generated-artifact dependency to migrate.

Compiler and import configuration are protected controls and require independent implementation and control review. The accepted control job reports protected changes with `mergeAuthorized: false`; the coordinator separately validates exact-candidate reviews, required CI, and the control decision under [the integration policy](../automation/CONTROL-INTEGRATION.md). Passing local quality checks is not merge authorization.

## Primary references

Checked on 14 September 2026: the [TypeScript handbook](https://www.typescriptlang.org/docs/handbook/intro.html), [module resolution reference](https://www.typescriptlang.org/docs/handbook/modules/reference.html), and [`types` option documentation](https://www.typescriptlang.org/tsconfig/types.html). Explicit `types` limits automatically included globals; it does not prevent imports of installed type declarations. The import checker supplies that separate architectural constraint.
