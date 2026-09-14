# Ariadne execution planning — 14 September 2026

Quality bootstrap B01 / [GitHub #94](https://github.com/thomasmuys/ariadne/issues/94) is now execution position 0, before all other work. It blocks the former roots #2/#3. The queue has 93 work issues and 123 direct blockers; the original catalogue IDs and positions 1–92 remain unchanged. Runnable CI/coverage is required by the bootstrap; unavailable account-level merge enforcement is a separate automation activation constraint.

The original 233-item catalogue is split into three lists without renumbering:

- [First: 89 items](FIRST.md)
- [Next: 102 items](NEXT.md)
- [Explore: 42 items](EXPLORE.md)

[EXECUTION-ORDER.md](EXECUTION-ORDER.md) orders First and three added prerequisites into seven phases. It explains scope conflicts and links each work item to GitHub. The live tracker is [GitHub issue 1](https://github.com/thomasmuys/ariadne/issues/1).

The technical entries are enablers, the features own user behavior, and the connection/delivery entries verify integrated workflows. All receive separate issues for traceability. Only listed blockers are hard prerequisites; the numbered queue is the recommended order for sequential work.

`execution-plan.json` is the machine-readable plan. `published/*.json` records issue creation results and exact original bodies; `github-issues.json` maps catalogue IDs to issue numbers. These are dated planning snapshots, not a live mirror of subsequent issue edits or completion.

`build-plan.cjs` validates exact First coverage and the dependency order, removes redundant transitive blocker edges, and generates the three lists and execution document. Run it with Node from any directory. Regeneration does not publish issues or change the original catalogue.

`link-dependencies.ps1` adds only missing native blockers to the identified planning issues, checks repository/title/marker identity, and reads each dependency set back. It can resume after interruption. Run with `-VerifyOnly` for read-only verification. It uses the authenticated GitHub CLI because the GitHub connector provides issue creation but no dependency-write tool. API reference: [GitHub issue dependencies](https://docs.github.com/en/rest/issues/issue-dependencies).

`validate-plan.cjs` checks coverage, stable rendered catalogue IDs, acceptance checks, published issue-body snapshots, tracker links, and the acyclic dependency graph. Add `--published` to also validate the native dependency read-back report. `remote-issues.json` and `dependency-verification.json` are dated verification snapshots; refresh them before auditing subsequent GitHub changes.

No application features, production migration, or repository push are part of this planning change.
