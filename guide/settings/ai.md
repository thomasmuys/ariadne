# AI

Ariadne works with the AI subscriptions you already have, such as Claude, ChatGPT or Gemini, and with models on your own computer. It reaches each one through that company's own app on your computer, signed in to your plan. It never asks for an API key, and won't run a tool that is set up to use one.

## Assistant and subscriptions

**Connections** lists the routes Ariadne reaches models through, and what each is for:

- **Claude Code** (your Claude subscription): the [assistant](/use/assistant), [Mail](/use/mail) and agent runs. It shows whether Claude Code is signed in; **Check again** asks once more after you sign in.
- **Codex** (your ChatGPT subscription): the [assistant](/use/assistant#models) and [agent runs](/use/agent-runs). Choose **Sign in with ChatGPT** when you run `codex login`; Ariadne refuses a Codex set up with an API key.
- **Gemini CLI** (your Google account): the [assistant](/use/assistant#models) and [agent runs](/use/agent-runs). Choose **Sign in with Google** when you first run `gemini`; Ariadne refuses a Gemini CLI set up with an API key.
- **Antigravity CLI** (your Google account): [agent runs](/use/agent-runs).
- **Local model server** (Ollama, LM Studio or similar): the assistant and Mail.

Sign each tool in once in a terminal with the command shown, such as `claude auth login`.

The same model can come through more than one connection, so every model menu lists models under the connection they run through, and shows the one you picked with it, such as **Claude Opus 5.5 · Claude Code**. Under each connection, **Name in model pickers** lets you call it what you like, such as "Work Claude". Press Enter or click away to save; the new name shows in every model menu and in agent runs. Clear the field to go back to the tool's own name.

**Default model** sets what [Mail](/use/mail), and [projects](/start/projects#choose-a-project-s-ai-model) without a model of their own, use:

- **Runs on**: **Claude Code** for your Claude subscription, or **Local model server** for a model server such as Ollama or LM Studio. For a local server, fill in its **Model server address** and press **Save and check** to list its models. For the assistant to change pages and tasks, pick a model that supports tools, such as `qwen3:8b`.
- **Model**: which of its models.

If an older version of Ariadne had saved API keys, it deletes them when it updates and says so here once.

## Agents

**Queued runs at a time** sets how many [queued agent runs](/use/agent-runs#queue-and-review) work at once, from 1 to 5 (2 by default). A queued run waits its turn, then works on a new Git branch in its own copy of the folder.

**Improve Ariadne…** opens [Improve Ariadne](/use/agent-runs#improve-ariadne).
