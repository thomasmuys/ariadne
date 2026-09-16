# Historical development automation

These four documents preserve the previous protocol captured from accepted main `6ccf15193a25707bcf6ff789927cb9ed459d1aac`. Their heartbeat, per-issue task, controller and bootstrap directions are superseded by the [current operating model](../../OPERATING-MODEL.md).

Keep these files as evidence and as reference when diagnosing legacy helper code or old receipts. `policy.proposed.json` is a historical proposal, not loaded runtime configuration. Links and repository-relative paths inside these copies retain their original context. No historical receipt, failed result or external ledger is rewritten by this archive.

New work uses a simple orchestrator checkpoint with live GitHub and agent observations. It does not register work through the legacy helper state machine or restart the removed schedule. Retiring unused helper code is optional later cleanup, not a prerequisite for this process.
