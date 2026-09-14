# Planning and publication verification

## Quality bootstrap follow-up

Added B01 / GitHub #94 at position 0 and verified native blockers from #2 and #3 to #94. Current totals: 93 work issues, one tracker, and 123 direct blockers. B01 is the sole unblocked root; every original First item is downstream of it. Existing catalogue IDs and execution positions 1–92 are preserved. The generator, mappings, tracker, issue-body snapshots, and dependency report include this follow-up. The original 121 edges retain their previous read-back evidence; the two added edges were read back after creation.

## Original publication audit

Verified on 14 September 2026 against `thomasmuys/ariadne`.

- All 233 original catalogue IDs are preserved: First 89, Next 102, Explore 42; none are unclassified.
- Three explicit prerequisites are added: A01 safe schema upgrades, A02 automated build checks, A03 representative fixtures.
- Created 92 work issues, GitHub #2–#93, and one execution/priority tracker, #1.
- Every original First item has exactly one issue. Next and Explore remain separate catalogues in the tracker and local documents.
- Read back all 92 issue titles, bodies, acceptance checks, and open states; they match the prepared issue records.
- Read back the tracker through both the GitHub connector and REST; its ordered links and catalogue content match the local snapshot, allowing a final Markdown newline.
- Created and read back all 121 native GitHub blocker relationships across the 92 work issues. Each set exactly matches the planned direct dependencies.
- The graph has no cycles. All 91 other work items feed the final First completion gate; the two roots are catalogue 226 / GitHub #2 and catalogue 187 / GitHub #3.
- Verified that rendered list labels preserve catalogue IDs even where priorities skip numbers.
- The publication and dependency scripts completed successfully. No application implementation or production data migration was performed.

Commands used for the final audit:

```powershell
node docs/ideation/2026-09-14/build-plan.cjs
node docs/ideation/2026-09-14/validate-plan.cjs --published
```

`remote-issues.json` and `dependency-verification.json` capture the publication-time read-back. These are snapshots, so later issue edits/completions require refreshed evidence. Native blocker API reference: [GitHub documentation](https://docs.github.com/en/rest/issues/issue-dependencies).
