# Subscription-Backed Agent Runtimes

**Status:** Working architecture hypothesis; policy-sensitive

**Verified:** 13 July 2026 against linked official sources
**Hard constraint:** Prefer existing paid consumer subscriptions; do not make ordinary pay-as-you-go model APIs the primary path.

## Core implication

A ChatGPT, Claude, or GitHub Copilot subscription is not a general API key. Ariadne can use officially supported agent products that authenticate with those subscriptions, but it must not assume arbitrary high-volume model calls, stable unattended service access, or unlimited usage.

Therefore:

> .NET owns Ariadne; subscription-authenticated agents run as local, replaceable execution engines at its edge.

## Provider map

| Provider path | Subscription use | Integration | Important boundary |
| --- | --- | --- | --- |
| **OpenAI Codex** | Sign in with ChatGPT for Codex plan access | Launch `codex app-server`; direct C# JSON-RPC client over stdio first | Codex is an agent product, not general ChatGPT API replacement. |
| **Claude Code / Agent SDK** | Current Anthropic notice says Agent SDK, `claude -p`, and third-party app use still draw from subscription limits | TypeScript/Python sidecar or supervised `claude -p` process | Policy changed, was scheduled to change, then paused; adapter must be replaceable. |
| **GitHub Copilot SDK** | Official SDK supports signed-in Copilot user and subscription | Native `GitHub.Copilot.SDK` .NET package | SDK/CLI feature parity is not complete; usage remains plan-limited. |
| **Local models** | No vendor subscription required | Local server, ONNX, or other replaceable adapter | Hardware, quality, and model distribution become user concerns. |

## OpenAI Codex

### Supported shape

Official Codex repository documents `codex app-server` as bidirectional JSON-RPC used to power rich Codex interfaces. It supports newline-delimited JSON over stdio and also documents WebSocket and Unix-socket transports, with non-stdio options carrying different stability caveats. Protocol schema can be generated from installed Codex version.

User signs in through official Codex flow with ChatGPT or chooses API-key authentication. Ariadne should require and display the subscription-authenticated mode when avoiding API billing; it must not silently fall back to an environment API key.

Proposed adapter:

```text
Ariadne.AgentHost (.NET)
  launches codex app-server
  speaks version-matched JSON-RPC
  maps Thread/Turn/events/approvals to Ariadne Agent Run
  never reads Codex credential files
```

Direct C# client is preferable to a TypeScript sidecar because protocol is language-neutral. A sidecar is justified only when an official SDK provides material behavior that would otherwise be expensive or fragile.

### Boundaries

- Codex remains optimized for coding and tool-using work. Validate non-code inbox/knowledge use cases rather than assuming model API equivalence.
- ChatGPT subscription entitlement and Codex limits can change.
- App-server protocol evolves; generate or pin versioned schema and capability-negotiate.
- Approval events must map into Ariadne policy without auto-approving vendor prompts.
- Do not automate ChatGPT website or extract browser/session credentials.

Primary sources: [Codex app-server README](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md), [OpenAI Codex get started](https://openai.com/codex/get-started/), [using Codex with a ChatGPT plan](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan), [App Server architecture article](https://openai.com/index/unlocking-the-codex-harness/).

## Anthropic Claude

### Current supported shape

Claude Pro and Max include Claude Code through Claude account login. For application control, practical paths are:

- Claude Agent SDK in TypeScript or Python sidecar;
- non-interactive `claude -p` supervised by .NET;
- interactive Claude Code only for user-driven work, not hidden automation.

Anthropic's current help notice says a planned 15 June 2026 usage change was paused. For now, Agent SDK, `claude -p`, and third-party app use continue to draw from subscription usage limits. Separately, Agent SDK documentation says third-party developers may not offer Claude account login or subscription rate limits in their products without prior approval. A private tool operated only by its owner is materially different from offering authentication to customers, but exact boundary remains policy-sensitive and must be rechecked before distribution.

### Proposed adapter

```text
Ariadne.Core (.NET)
  starts run through local Claude adapter

Ariadne.AgentHost.Claude (TypeScript or Python)
  uses official Agent SDK
  connects to Ariadne MCP tools
  streams normalized events
  requests approval for sensitive calls
```

Start with `claude -p` only if output/event/approval needs are simple. Use Agent SDK when sessions, hooks, subagents, MCP, structured events, or provider-native controls justify sidecar.

### Boundaries

- Treat subscription-backed SDK use as private, individual automation unless Anthropic explicitly supports broader distribution model.
- Do not share or pool one subscription across users.
- Do not set `ANTHROPIC_API_KEY` in subscription runtime environment unless metered API billing is intentionally enabled.
- Keep sidecar away from primary DB and secrets not needed for its tools.
- Design a hard stop at usage limit; never auto-enable usage-based credits.

Primary sources: [Claude Code setup and authentication](https://docs.anthropic.com/en/docs/claude-code/getting-started), [Claude Agent SDK plan notice](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), [Claude Agent SDK overview](https://platform.claude.com/docs/en/agent-sdk/overview).

## GitHub Copilot

### Supported shape

GitHub documents a native .NET package:

```text
dotnet add package GitHub.Copilot.SDK
```

SDK can bundle/provide Copilot CLI, create sessions, stream, register custom tools, and use stored signed-in user credentials. GitHub authentication documentation explicitly marks signed-in-user mode as requiring Copilot subscription.

This is cleanest native .NET subscription path and best first adapter for validating Ariadne's runtime abstraction.

### Boundaries

- Copilot remains strongly developer-oriented; validate general management work.
- Some CLI features are not exposed through SDK.
- Subscription plans impose usage and concurrency limits.
- OAuth/PAT or headless modes require separate security design.
- BYOK is not desired default because it reintroduces provider API billing.

Primary sources: [Copilot SDK getting started](https://docs.github.com/en/copilot/how-tos/copilot-sdk/getting-started), [Copilot SDK authentication](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate), [SDK/CLI compatibility](https://docs.github.com/en/copilot/how-tos/copilot-sdk/troubleshooting/compatibility).

## Application-owned runtime contract

Do not spread vendor session types through domain modules.

```csharp
public interface IAgentRuntime
{
    string ProviderId { get; }
    AgentCapabilities Capabilities { get; }

    IAsyncEnumerable<AgentEvent> RunAsync(
        AgentRunRequest request,
        CancellationToken cancellationToken);

    Task CancelAsync(
        AgentRunId runId,
        CancellationToken cancellationToken);

    Task ResumeAsync(
        AgentRunId runId,
        AgentContinuation continuation,
        CancellationToken cancellationToken);
}

public sealed record AgentCapabilities(
    bool SupportsTools,
    bool SupportsMcp,
    bool SupportsStructuredOutput,
    bool SupportsFiles,
    bool SupportsBrowser,
    bool SupportsPersistentSessions,
    bool SupportsUsageEvents,
    bool SupportsCheckpointing);
```

Capabilities must be discovered or versioned; hard-coded provider assumptions will age quickly.

Candidate implementations:

```text
CopilotSubscriptionRuntime
CodexSubscriptionRuntime
ClaudeSubscriptionRuntime
LocalModelRuntime
DisabledRuntime
```

`DisabledRuntime` matters: product should explain unavailable provider and preserve queued work instead of failing unpredictably.

## Agent event normalization

Ariadne Agent Run should record provider-neutral events:

- RunStarted
- MessageDelta / MessageCompleted
- ToolProposed
- ApprovalRequested / ApprovalResolved
- ToolStarted / ToolCompleted / ToolFailed
- ArtifactProduced
- UsageObserved
- CheckpointCreated
- RunPaused / Resumed / Cancelled / Failed / Completed

Keep provider-native payload reference for diagnostics, but do not make UI depend on it.

## Tool boundary

Expose application capabilities in two forms:

1. Native C# function registration for in-process .NET runtimes.
2. MCP server for Codex, Claude, Copilot, and future external runtimes.

Example tools:

```text
projects.search
projects.read_context
work.create_open_loop
knowledge.search
knowledge.save_candidate_memory
email.read
email.prepare_reply
calendar.find_availability
calendar.propose_event
approvals.request
```

Tool naming should describe domain action, not storage operation. No `execute_sql`, generic `update_record`, or unrestricted filesystem tool in ordinary Ariadne agents.

## Approval and execution path

```text
Agent proposes tool call
  -> validate schema
  -> identify user, Agent, Run, and scope
  -> authorize capability
  -> calculate risk/approval requirement
  -> request or reuse valid approval
  -> enforce idempotency
  -> execute application command
  -> record side effects and result
  -> return normalized result to runtime
```

Approval belongs to Ariadne even if provider also has an approval prompt. Provider approval protects its runtime; Ariadne approval protects its domain.

## Workload allocation

Subscription agents are scarce, interactive resources. Use them after deterministic reduction.

| Workload | Preferred engine |
| --- | --- |
| Fetch and parse email/RSS | C# connector |
| Deduplication, cursors, filters, retries | C# |
| Full-text indexing | Local database/search |
| Embeddings | Local model |
| Simple known classifications | Rules or small local model |
| Batch digest after filtering/grouping | Subscription agent |
| Important reply draft | Subscription agent |
| Cross-project synthesis | Subscription agent with cited retrieval |
| Code changes | Codex or Copilot |
| Ambiguous planning/research | Claude, Codex, or Copilot based on measured quality |
| State mutation | Deterministic application command after policy/approval |
| High-frequency UI assistance | Cache, rules, or local model |

Do not invoke a premium runtime for every email, feed item, keystroke, or tag suggestion.

## Local Agent Host

Agent Host should:

- detect installed runtimes and versions;
- report authentication state without exposing secrets;
- launch, supervise, stop, and update local processes;
- isolate environment variables;
- negotiate capabilities;
- normalize events;
- apply time, concurrency, and workspace limits;
- connect runtime to scoped MCP tools;
- survive process crash and app restart;
- expose provider health and usage-limit signals;
- keep logs redacted.

It should not:

- own Projects or knowledge;
- connect directly to primary DB;
- auto-approve sensitive actions;
- copy vendor credential files;
- silently switch to API billing;
- share a personal account across users;
- become only store of Agent Run state.

## Deployment implications

### Best fit: private local application

Official CLIs manage their own login on user's machine. Avalonia companion or .NET Agent Host supervises them. Browser UI connects to same local backend.

### Viable: home server plus trusted local bridge

Central server stores Ariadne data; local workstation performs subscription agent work. Requires mutually authenticated, encrypted, revocable device channel and clear offline behavior.

### Poor fit: public SaaS using developer's subscriptions

Do not use one personal account as shared inference backend. Public distribution requires explicit vendor-supported per-user authentication or ordinary commercial API arrangements and separate terms review.

## Failure modes to design now

- provider not installed;
- login expired;
- subscription tier lacks feature;
- usage limit reached;
- runtime asks for interactive login;
- runtime or protocol version changed;
- approval arrives after Run timeout;
- tool completed but response was lost;
- agent repeats a non-idempotent call;
- local machine sleeps or disconnects;
- user switches accounts;
- provider policy disables third-party use;
- premium runtime unavailable while automation schedule fires.

Expected behavior: queue, pause, degrade, or route elsewhere. Never corrupt underlying workflow.

## Cost and quota strategy

Even without per-token API billing, usage has opportunity cost and caps.

Track:

- runs and wall-clock duration;
- provider usage events when available;
- requests rejected by quota;
- value category and user feedback;
- cache/reuse rates;
- agent work avoided by deterministic preprocessing;
- time spent waiting for local runtime.

Do not invent a false cross-provider token budget when runtimes expose incomparable metrics. Track observed capacity and outcomes.

## Policy watchlist

Revalidate before implementation and periodically afterward:

- whether Codex app-server may be embedded in intended private distribution mode;
- ChatGPT plan access and Codex limits;
- app-server protocol stability and supported transports;
- Anthropic Agent SDK/`claude -p` subscription policy;
- third-party Claude app authentication terms;
- Copilot SDK general availability, subscription eligibility, and CLI parity;
- rules on unattended and shared use;
- whether provider runtimes permit chosen MCP tools and non-code workloads.

Store verification date and source URL in adapter documentation. Policy change is normal operational risk, not exceptional surprise.

## Recommended validation order

1. Implement provider-neutral Agent Run/event model with fake runtime.
2. Add native Copilot .NET adapter.
3. Add Codex app-server client with generated protocol schema.
4. Add Claude CLI proof; adopt Agent SDK sidecar only if needed.
5. Expose two read tools and one approval-required write tool through MCP.
6. Simulate quota, expired login, crash, duplicate tool call, and delayed approval.
7. Compare provider quality on one code and one non-code Ariadne workflow.

This order validates architecture without making vendor integration the product core.
