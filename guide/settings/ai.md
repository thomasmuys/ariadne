# AI

## Assistant and keys

Sets the AI provider and model that [Mail](/use/mail), and [projects](/start/projects#choose-a-project-s-ai-model) without a model of their own, use. The [assistant](/use/assistant) uses your Claude Code sign-in by default, and can also pick any model you set up here.

- **Provider**: **Anthropic**, **OpenAI**, **Google**, or **On this computer** for a local model server.
- **Model**: the provider's models.
- **API key**: paste a key and press **Save key**. Keys are kept on this computer by Ariadne and only sent to that provider. **Remove key** deletes it.
- **Model server address** (On this computer): Ollama, LM Studio or another OpenAI-compatible server, which needs no key. Press **Save and check** to list its models. For the assistant to change pages and tasks, pick a model that supports tools, such as `qwen3:8b`.

## Agents

**Queued runs at a time** sets how many [queued agent runs](/use/agent-runs#queue-and-review) work at once, from 1 to 5 (2 by default). A queued run waits its turn, then works on a new Git branch in its own copy of the folder.

**Improve Ariadne…** opens [Improve Ariadne](/use/agent-runs#improve-ariadne).
