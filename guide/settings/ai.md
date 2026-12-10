# AI

Ariadne works with the AI subscriptions you already have, such as Claude, ChatGPT or Gemini, and with models on your own computer. It reaches each one through that company's own app on your computer, signed in to your plan. It never asks for an API key, and won't run a tool that is set up to use one.

## Assistant and subscriptions

**Connections** lists the routes Ariadne reaches models through, what each is for, and whether it is set up:

- **Claude Code** (your Claude subscription): the [assistant](/use/assistant), [Mail](/use/mail) and agent runs.
- **Codex** (your ChatGPT subscription): the [assistant](/use/assistant#models) and [agent runs](/use/agent-runs). Choose **Sign in with ChatGPT** when you run `codex login`.
- **Gemini CLI** (your Google account): the [assistant](/use/assistant#models) and [agent runs](/use/agent-runs). Choose **Sign in with Google** when you first run `gemini`.
- **Antigravity CLI** (your Google account): [agent runs](/use/agent-runs).
- **Local model server** (Ollama, LM Studio or similar): the assistant and Mail.

Each row checks its tool when you open the section, without using any of your plan, and shows:

- **Ready**, **Needs attention**, **Not installed**, or for the local server **Not running**.
- The tool's **Version**, where it is **Installed at**, and who it is **Signed in as** where the tool says (your email and plan for Claude Code and Codex, your Google account for Gemini CLI). Antigravity CLI keeps its sign-in in your computer's keychain, so only **Test** can check it. For the local server, its **Address** and how many models it **Has**.
- What is wrong, in red, with a way to fix it: **Install…** opens the tool's install page, and a command such as `claude auth login` with **Copy**, to paste into a terminal. Ariadne refuses a tool set up with an API key; the row says so and how to sign in with your subscription instead.

**Test** asks the tool for one word, the same way the assistant asks it, and says what it answered and how long it took, or why it failed. It uses a little of your plan (Claude Code asks its smallest model). Antigravity CLI isn't asked anything: its test starts it and checks it can open a session, which also shows whether it is signed in. **Check again**, beside **Connections**, checks every tool once more after you install or sign in to one. The **Get started** checklist on Home and the assistant's **Model** menu show what the last check found, so all three always agree.

The same model can come through more than one connection, so every model menu lists models under the connection they run through, and shows the one you picked with it, such as **Claude Opus 5.5 · Claude Code**. Under each connection, **Name in model pickers** lets you call it what you like, such as "Work Claude". Press Enter or click away to save; the new name shows in every model menu and in agent runs. Clear the field to go back to the tool's own name.

**Default model** sets what [Mail](/use/mail), and [projects](/start/projects#choose-a-project-s-ai-model) without a model of their own, use:

- **Runs on**: **Claude Code** for your Claude subscription, or **Local model server** for a model server such as Ollama or LM Studio. For a local server, fill in its **Model server address** and press **Save and check** to list its models. For the assistant to change pages and tasks, pick a model that supports tools, such as `qwen3:8b`.
- **Model**: which of its models.

If an older version of Ariadne had saved API keys, it deletes them when it updates and says so here once.

## Agents

**Queued runs at a time** sets how many [queued agent runs](/use/agent-runs#queue-and-review) work at once, from 1 to 5 (2 by default). A queued run waits its turn, then works on a new Git branch in its own copy of the folder.

**Improve Ariadne…** opens [Improve Ariadne](/use/agent-runs#improve-ariadne).
