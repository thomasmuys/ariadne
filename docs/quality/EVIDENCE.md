# B01 verification evidence

Issue [#94](https://github.com/thomasmuys/ariadne/issues/94), implementation [PR #95](https://github.com/thomasmuys/ariadne/pull/95), branch `codex/issue-94-quality-bootstrap`. Verified on 14 September 2026. Accepted base: `771ec1ab1dc02b0de84df51c0175767779dc26f5` (fetched before branching; native `blocked_by` response for #94 was empty).

## Hosted positive and negative demonstrations

| Candidate                                                                  | Head SHA                                   | Workflow result                                                                        | Aggregate evidence                                                                                                    |
| -------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Initial implementation #95                                                 | `fb84558c8b10ce964aa74c7207f1be27172e1b02` | [34855809148: success](https://github.com/thomasmuys/ariadne/actions/runs/34855809148) | [`ariadne/ci` 104015548715: success](https://github.com/thomasmuys/ariadne/actions/runs/34855809148/job/104015548715) |
| Disposable passing [PR #96](https://github.com/thomasmuys/ariadne/pull/96) | `fb84558c8b10ce964aa74c7207f1be27172e1b02` | [34855917132: success](https://github.com/thomasmuys/ariadne/actions/runs/34855917132) | [`ariadne/ci` 104015981580: success](https://github.com/thomasmuys/ariadne/actions/runs/34855917132/job/104015981580) |
| Disposable failing [PR #97](https://github.com/thomasmuys/ariadne/pull/97) | `061d1092966610eb40e82872367cbbe73a82c28f` | [34855931657: failure](https://github.com/thomasmuys/ariadne/actions/runs/34855931657) | [`ariadne/ci` 104015973933: failure](https://github.com/thomasmuys/ariadne/actions/runs/34855931657/job/104015973933) |

All three use the accepted base above. Both passing runs completed every install, type, format, lint, boundary, coverage, gate verification, and planning step on **Linux and Windows**. Each aggregate check is produced by GitHub Actions (`app.id=15368`, `slug=github-actions`) for the recorded head SHA. That identifies the observed producer; it does not make PR-authored workflows trusted attestations.

The negative PR adds only `tests/ci-negative.test.ts` with one intentional `expect(true).toBe(false)` assertion. Both OS jobs failed specifically in `npm run test:coverage` with `AssertionError: expected true to be false` and exit 1. The aggregate then ran and failed with `Error: Required job quality did not succeed`, exit 1. Later verification/planning steps were skipped, never interpreted as successful. Because Vitest does not emit coverage after that failing run, the required artifact upload also reported no files; this is an additional failure, not the original cause. The failing commit is not on the implementation branch. Both demonstration PRs are disposable and must remain unmerged.

Passing #96 artifacts: `coverage-ubuntu-latest` (artifact ID `10352363411`) and `coverage-windows-latest` (ID `10353007020`); both were present and unexpired when inspected. They contain the quality LCOV/HTML/JSON reports and separate synthetic verification summary. Retention is 14 days; the permanent commit/run/job identifiers above remain the reproduction record.

Subsequent #95 commits strengthen verification to use the production lint/type configuration and add a real isolated-Git base/head comparison test, plus this evidence record. They do not change the demonstrated workflow or aggregate algorithm. The final PR check must be verified again for its exact head; the original passing run is not certification of a newer revision.

## Local checks

Node `24.19.0`, npm `12.0.2`, Windows. `npm ci --ignore-scripts` succeeded from a regenerated clean dependency directory with the committed lockfile (191 packages, audit: zero vulnerabilities). `npm run quality` completed successfully: typecheck, formatting, lint, boundaries, coverage, gate verification, and plan consistency validation. The host has an unrelated npm user-config warning and its global npm 10 resolver failed during initial setup; a temporary npm 12 package/wrapper under ignored `.quality-tmp` was used without changing global tools. CI independently reproduced the installation on clean hosted runners.

- 33 aggregate/control unit cases: exact complete success accepted; missing/malformed/extra/non-success results rejected; control paths and invalid revision inputs rejected.
- 8 gate verification cases in the final harness: real type, format, lint, cycle, domain and private-import violations; never-imported source plus failing line/branch thresholds; and actual Git base/head diffs allowing ordinary documentation but rejecting a proposed replacement control program.
- Initial tooling-only report: 58.62% lines, 63.63% branches. `aggregate.ts` is 100% lines/branches; unimported CLI files remain visible at 0%. These are observed tooling measurements, **not an application baseline or threshold**. Synthetic files are reported separately and contribute nothing to these totals.
- Planning validator: 233 catalogue entries (89 First, 102 Next, 42 Explore), 93 work issues plus tracker, 123 acyclic native-blocker snapshot edges. The validator checks dated snapshots, not live GitHub completion.
- Approved `AGENTS.md`, architecture, automation, and ideation material was copied from the planning worktree. No `docs/handoffs`, personal library, credentials, or saved-project uncommitted files were copied. Historical ideation snapshots retain their original formatting (including four inherited blank-EOF warnings in Git whitespace inspection).

Reproduce the hosted observations with `gh run view <run-id> --repo thomasmuys/ariadne --json jobs,headSha,conclusion`, `gh run view 34855931657 --repo thomasmuys/ariadne --log-failed`, and `gh api repos/thomasmuys/ariadne/commits/<head-sha>/check-runs`. Never pass GitHub credentials to test scripts.

## Remaining independent integration and activation gates

Read-only `GET /repos/thomasmuys/ariadne/branches/main` confirmed `protected=false` and the base above. `GET /repos/thomasmuys/ariadne/rulesets` returned HTTP 403 requiring GitHub Pro or public visibility. Repository visibility, billing, protections, and auto-merge settings were not changed. **Failed CI does not prevent merging on this account.** This is an external unattended-merge activation limitation, not a claim that the quality demonstrations failed.

No `ariadne/review` or `ariadne/policy` producer, reviewer identity, trusted controller receipt, or unattended merge process has been implemented here. Independent Astra review of the final base/head and an additional control-system review under the previously approved policy remain required. The initial exact-base bootstrap warning is not review approval. #94 stays open until independently verified integration. This implementation task must neither merge its own PR nor certify its independent review.
