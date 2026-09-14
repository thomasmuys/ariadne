# AI-managed development for Ariadne

Status: concrete operating design, not an installed dispatcher or active merge system. The user intends AI to pick up approved issues, implement each in its own Codex task, review, repair, and merge automatically. Routine passing work should require no human approval. Product decisions, unavailable account capabilities, and unresolved failures still need a clear escalation path.

## Observed starting state — 14 September 2026

Follow-up: quality bootstrap B01 / [#94](https://github.com/thomasmuys/ariadne/issues/94) has been placed before the entire queue. There are now 93 work issues and 123 native blockers. It establishes the initial runnable checks without waiting for #13. The user's current account does not enforce the ruleset; bootstrap can complete with verified check results, while server-enforced unattended merging remains unavailable. A controller-only alternative would require an explicit operating-policy decision acknowledging that GitHub cannot prevent bypasses.

- The First backlog has 92 work issues (#2–#93) and 121 verified native blockers; #1 is its tracker.
- GitHub `main` is `771ec1ab1dc02b0de84df51c0175767779dc26f5`, the empty-README commit. Local handover and ideation work has not all been published there.
- GitHub reports `main` unprotected and `allow_auto_merge=false`.
- Both ruleset and classic branch-protection reads return HTTP 403 with a requirement to upgrade to GitHub Pro or make the repository public. Keep the repository private; obtain a plan supporting private-repository protections before arming unattended merges.
- The current Codex app exposes task creation, explicit Astra selection, worktrees, task messages/status, and recurring automations. End-to-end scheduled dispatch with these connectors has not yet been tested for this project.
- There is no application scaffold, CI, trusted review check, dispatcher state store, or merge gate in the repository yet.

## B01 implementation evidence

Issue #94 / PR #95 supplies the initial TypeScript quality scaffold and the observed `ariadne/ci` producer. Passing and deliberately failing hosted runs are recorded in `../quality/EVIDENCE.md`; commands and coverage policy are in `../quality/QUALITY.md`. The starting-state inventory above is historical. Independent review and integration of the final PR revision are still required. No trusted review/policy producer, dispatcher, credential separation, or unattended merge activation is established by CI bootstrap.

## Responsibilities

| Role                    | Job                                                                            | Authority                                                           |
| ----------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Controller              | Reconcile issues/tasks/PRs, claim ready work, dispatch, retry, report          | Operational orchestration through a validated policy                |
| Implementation task     | Implement one issue, verify it, open/update its PR, fix review findings        | Assigned branch and worktree; cannot certify its review             |
| Independent review task | Inspect the exact PR revision and requirements; test important paths           | Read/test and produce a structured verdict; no implementation edits |
| Deterministic gate      | Validate trusted CI/review evidence, policy, freshness, enrollment, and claims | Produce required policy/review checks                               |
| Merge actor             | Merge only the verified candidate and observe post-merge results               | Narrow merge authority, no bypass                                   |

Use GPT-6 Astra explicitly for all model roles. Initial implementation/controller effort is high; architecture/review is xhigh. Keep model configuration centralized, record actual task settings, and do not assume the GitHub-hosted reviewer uses a selectable model. A future model upgrade runs representative implementation/review exercises before replacing the default.

The same model in a fresh task is an independent execution, not independent training or a guarantee of different blind spots. CI, invariants, fault tests, and reproducible evidence provide additional checks. Codex's permission auto-review is a tool-approval mechanism; it is not acceptance testing or PR code review.

## One issue, one implementation task

Maintain one long-lived controller task with a heartbeat, rather than an automation for every issue. On an eligible issue, create a dedicated Codex project task in its own worktree from accepted `main`, with Astra selected explicitly. Use `codex/issue-<number>-<slug>` when establishing its branch. The task receives the issue URL, criteria, verified dependencies, base SHA, scope, applicable instructions, and controller claim token.

Link the issue number, canonical Codex task ID, host, branch, worktree, PR number, and attempt in a durable ledger. Use the returned canonical task ID; a pending client ID is not interchangeable with it. If task creation times out, reconcile the pending dispatch token and app task inventory before trying again. An issue must not acquire a second implementation task merely because the first is slow.

Repairs continue in the same implementation task. Reviews run in separate fresh tasks, identified by issue and PR head SHA. A changed head requires a new review result. Do not turn the implementation conversation into its own independent reviewer.

Only the explicitly enrolled First issues are candidates. Ordinary newly opened issues, comments, and modified titles cannot enroll work or authorize repository administration. Next/Explore and unrelated repositories remain outside the controller's scope until deliberately enrolled.

## Dispatch and recovery

1. Acquire the single-controller lock; a second heartbeat exits without dispatching.
2. Read trusted configuration from accepted `main`, active pause state, operational limits, and the durable ledger. Check host/project/tool/model availability.
3. Reconcile existing tasks, pending task creations, PRs, checks, and merges before creating work. Record transitions before external actions and their receipts afterward.
4. Read live GitHub issue/dependency state. A prerequisite counts as fulfilled only with completed implementation/decision evidence on accepted `main`; an issue closed as duplicate/not-planned does not automatically satisfy it.
5. Pick the earliest eligible enrolled issue without an existing claim/task/PR. Re-read eligibility and commit a unique claim before dispatch.
6. Start at most one implementation and one independent review at a time. Shared contracts, schemas, and lockfiles stay serialized initially. Increase concurrency only after pilot evidence and explicit policy change.
7. Continue an active task or send findings back for repair. Distinguish paused/rate-limited/offline from crashed. Never infer completion from an idle task.
8. Merge only through the gate described below. Reconcile the merge result and confirm required post-merge checks before releasing downstream issues.
9. Persist receipts and release the controller lock. Notify only on meaningful completion, a decision, a failure that exhausts retries, or changed activation requirements. Stay quiet when unchanged.

The ledger belongs in a per-user controller-data directory outside all worktrees. Use a transactional local store with a uniqueness constraint on repository/issue and a controller lock with fencing/generation. A lease expiring is not proof that a remote task stopped: reconcile it before assigning a new generation. The old generation must be rejected for merge/review actions. Labels and comments are useful projections, not a distributed lock or source of authority.

Record proposed action, dispatch token, claim generation, task/PR identifiers, reviewed base/head, check run IDs and producers, verdict, retry counters, merge receipt, and last observed state. Never store access tokens. Recover after a crash from GitHub and app observations without blindly repeating creation or merging.

Suggested states: eligible → claimed → dispatch-pending → implementing → PR-open → reviewing → changes-requested → implementing; or reviewing → merge-ready → merging → post-merge-verification → done. Any state can become paused or needs-attention. Model unavailability, exhausted usage, an unrecognized schema, or ambiguous task identity fails closed.

## Required evidence before merge

- The PR fulfills its enrolled issue and all prerequisites remain valid; its claim and branch are current.
- Required CI exists, ran for the current candidate, and succeeded. Missing, skipped, cancelled, timed-out, or stale required checks are not passes. For docs-only changes, the trusted classifier must require actual relevant validation, not a blanket success placeholder.
- A fresh independent Astra review explicitly passes, with the issue, base SHA, head SHA, acceptance evidence, tests inspected/run, and no unresolved P0/P1/P2 defects. Lower-priority preferences are recorded separately. A timeout, silent reviewer, reaction, or empty comment is not a pass.
- Review result provenance comes from the registered reviewer task through the trusted controller. The author cannot satisfy the review gate by writing a JSON file or posting a comment saying it passed.
- Changes to controller code, workflows, credentials, gate policy, check producers, or AGENTS instructions receive a second independent control-system review. Evaluate under the previously accepted policy, not the PR's replacement policy. No routine human gate is required for a change that passes this stricter process.
- Branch protection requires the intended check names and trusted producers, blocks direct/force pushes and deletion, and applies without routine admin bypass. The implementation environment has no gate-administration or trusted-check credential.
- Merge one PR at a time. Capture head/base SHAs, update against current `main`, rerun relevant checks, and invalidate review when head or base changes. Use server-enforced up-to-date checks plus a merge call pinned to the expected head; re-read state on any race or ambiguous response.

Preferred required contexts are `ariadne/ci`, `ariadne/review`, and `ariadne/policy`. Those names are proposals until actual check producers are installed and observed. Use a dedicated trusted GitHub App/check producer or equivalent separately credentialed service for attestation; ordinary PR-authored workflows cannot attest their own authorization. Validate the producer identity, candidate SHA, and policy version, not just the visible check name.

PR code is untrusted to the credentialed gate. Run its builds/tests in isolated jobs without merge/admin/check-signing credentials. A trusted workflow/service may inspect metadata and review receipts; it must not run PR scripts with those credentials. Account roles must be verified during bootstrap: different Codex tasks using the same powerful user token are not credential isolation.

When formal GitHub approving reviews are required, provision a reviewer identity distinct from the PR author. Otherwise require the trusted independent-review check. Do not assume a self-authored approval is valid or that a built-in Codex review automatically fulfills an approving-review rule.

## Failure handling and operational limits

Initial proposed limits are in `policy.proposed.json`: one implementation, one review, one merge, three new issues per day, three repair cycles per issue, two transient retries, and a 15-minute controller heartbeat. These are a conservative pilot policy, not product or platform limits.

After four active hours on one issue, preserve progress and surface the stall rather than retrying indefinitely. Retry transient service failures with backoff; continue repair in the same task. Stop new dispatch on exhausted usage or unavailable credentials; do not purchase credits or switch models automatically. Track daily starts and usage; paid API execution needs an explicit spending limit before it is introduced.

On post-merge failure, pause dispatch and merges immediately. Preserve diagnostics and open a repair or revert PR through the same review path. Do not blindly roll back data migrations. Deployment, installer distribution, production data migration, visibility changes, and billing changes are separate from permission to merge development PRs.

Provide pause/resume/status controls and a controller journal. The pause control must be checked again immediately before dispatch and merge. A local heartbeat requires the machine/app and project to be available; sleeping or closing the app does not provide an always-on service.

## Bootstrap before unattended work

1. Publish the current project instructions and approved planning documents so fresh worktrees see them. Inspect handover/private-data evidence before deciding what needs publishing; do not upload personal libraries wholesale.
2. Make private-repository branch protection available. Verify required GitHub capabilities and identities; retain private visibility.
3. Establish minimal runnable verification and the trusted CI/policy/review producers. Use a separate bootstrap sequence so the controller is not waiting for backlog issue #13 to build the checks that permit #13 to start. Later #13 owns expanded application CI; avoid duplicate implementation.
4. Implement and test the controller ledger, reconciliation, task adapter, reviewer result contract, merge gates, pause controls, and limits. Store configuration in the repository and secrets outside it.
5. Create a persistent controller task in the Codex app using Astra and test a manual dispatch cycle. Only then install its recurring heartbeat using the Codex automation tool. This is the integration test for real task visibility, scheduling, permissions, and return messages.
6. Exercise a disposable PR through dispatch → task → review → merge → post-merge verification. Inject duplicate heartbeats, timeout after task creation, stale review, failed/missing CI, failed review, changed base, model unavailability, forged result, crash after merge, and user pause. Demonstrate no duplicate task and no incorrect merge.
7. Run a small pilot from the approved issue queue. Compare actual criteria/evidence and recovery results. Arm normal unattended dispatch only after the readiness record is complete. Increase throughput gradually, through reviewed policy changes.

This bootstrap is development infrastructure, separate from the 233 product catalogue entries. It does not renumber or silently broaden First.

## Official references and limits

- [Codex AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md): instruction discovery and scoped review rules; instructions do not enforce repository permissions.
- [Scheduled tasks](https://learn.chatgpt.com/docs/automations?surface=app): local project availability, app/machine availability, recurring tasks, worktrees, and model selection.
- [Codex GitHub review](https://learn.chatgpt.com/docs/third-party/github): setup and automatic reviews. Built-in review is supplementary until its model, findings, and completion semantics meet this project's gate.
- [GPT-6 Astra](https://developers.openai.com/api/docs/models/gpt-6-astra): requested model family. Actual Codex task settings use the app's supported options.
- [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches): private-repository plan requirements and enforced checks.

The operating model and policy file remain a design/configuration proposal. The B01 CI evidence is separate and does not demonstrate that unattended execution, identity separation, or auto-merge is working.
