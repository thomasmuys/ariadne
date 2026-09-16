# Prepared delivery goal and prompt

Prepared only. Do not activate a goal or start feature work during documentation cleanup. Use the same single Codex task when the user explicitly starts delivery. Codex [goals](https://learn.chatgpt.com/use-cases/follow-goals) keep work moving across turns toward a verifiable stopping condition. Set a token budget only if the user supplies one.

## Goal

Complete the actionable GitHub backlog in thomasmuys/ariadne across First, Next and Explore, including newly created actionable follow-up issues. Use the First execution order for initial sequencing, then live dependencies and acceptance criteria across the full backlog. Preserve every roadmap idea and catalogue ID; speculative catalogue ideas without an actionable issue are not automatically implementation work. Deliver a usable personal knowledge and project workspace, including integrated personal-use and recovery acceptance.

For each implementation issue, merge its independently reviewed delivery PRs, pass required CI and post-merge acceptance, then complete the issue. Duplicate, superseded or no-code issues may close with a documented disposition; never close unfinished work to meet the goal. Actionable P2/P3 follow-ups do not block their parent PR, but remain part of eventual backlog completion.

Mark the goal complete only after a fresh live check confirms no remaining actionable open Ariadne issues, no unmerged delivery PRs, no active issue work and no unresolved verification. Blocked work keeps the goal incomplete: preserve its evidence and report the concrete external blocker. Follow the goal tools' actual completion and blocked-state rules; a pause, exhausted budget or blocker is not successful completion.

## Starting prompt

> Act as Ariadne's project manager in this one Codex task. Follow AGENTS.md and docs/automation/OPERATING-MODEL.md. You only orchestrate: delegate substantive investigation, design, implementation, testing, review and fixes to explicitly selected gpt-6-astra subagents with Medium reasoning. Do not create per-issue Codex tasks, schedules or recurring polling loops.
>
> Reconcile current main, live GitHub issues/blockers, existing work and preserved evidence before dispatch. Select ready work across the First/Next/Explore GitHub backlog and newly created actionable follow-ups; create, split, deduplicate and prioritize issues as needed. Preserve catalogue IDs and the full roadmap. Parallelize independent issues in isolated worktrees with clear shared-contract ownership; serialize merges and post-merge verification.
>
> For each issue, use an implementation agent, then one independent reviewer, then a distinct fix agent when needed. Review/fix repeats only for concrete P0/P1 defects. Turn actionable lower-priority findings into linked GitHub issues that remain in the goal backlog without blocking the parent PR. Required CI failures and incomplete acceptance still need completion; never hide them, lower severity to claim success or silently shrink scope. The same independent reviewer may recheck critical fixes. Reuse valid unchanged evidence.
>
> Inspect actual results and exact candidate checks before integrating. Keep a concise external checkpoint of issue, agent roles/IDs, worktree/branch, PR/base/head, review, CI/evidence, blocker and next action. Keep moving without routine approval questions, report meaningful progress, reconcile interruptions and preserve failures. Continue until a fresh live check confirms no remaining actionable open Ariadne issues, no unmerged delivery PRs, no active issue work and no unresolved verification, or the user directs otherwise. Verify required CI and post-merge acceptance before completing implementation issues. Document legitimate duplicate, superseded or no-code dispositions; never close unfinished work to claim success. Report actual external blockers and keep the goal incomplete while blocked, following the goal tools' status rules.
