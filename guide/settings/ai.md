# AI

Ariadne works with the AI subscriptions you already have, such as Claude, ChatGPT or Gemini, and with models on your own computer. You sign in with your subscription; you don't need an API key.

## Assistant and keys

Sets the AI provider and model that [Mail](/use/mail), and [projects](/start/projects#choose-a-project-s-ai-model) without a model of their own, use. The [assistant](/use/assistant) uses your Claude subscription through Claude Code by default, and can also pick a model set up here.

- **Provider** and **Model**: the subscription or local model server to use, and which of its models.
- **On this computer**: a local model server such as Ollama or LM Studio. Fill in its **Model server address** and press **Save and check** to list its models. For the assistant to change pages and tasks, pick a model that supports tools, such as `qwen3:8b`.

## Agents

**Queued runs at a time** sets how many [queued agent runs](/use/agent-runs#queue-and-review) work at once, from 1 to 5 (2 by default). A queued run waits its turn, then works on a new Git branch in its own copy of the folder.

**Improve Ariadne…** opens [Improve Ariadne](/use/agent-runs#improve-ariadne).
