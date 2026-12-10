# AI

Ariadne works with the AI subscriptions you already have, such as Claude, ChatGPT, Gemini or GitHub Copilot, and with models on your own computer. It reaches each one through that company's own app on your computer, signed in to your plan. It never asks for an API key, and won't run a tool that is set up to use one.

## Assistant and subscriptions

**Connections** lists the routes Ariadne reaches models through, what each is for, and whether it is set up:

- **Claude Code** (your Claude subscription): the [assistant](/use/assistant), [Mail](/use/mail) and agent runs.
- **Codex** (your ChatGPT subscription): the [assistant](/use/assistant#models) and [agent runs](/use/agent-runs). Choose **Sign in with ChatGPT** when you run `codex login`.
- **Gemini CLI** (your Google account): the [assistant](/use/assistant#models) and [agent runs](/use/agent-runs). Choose **Sign in with Google** when you first run `gemini`.
- **Antigravity CLI** (your Google account): [agent runs](/use/agent-runs).
- **Copilot CLI** (your GitHub Copilot subscription): the [assistant](/use/assistant#models) and [agent runs](/use/agent-runs). Sign in with your GitHub account when you run `copilot login`.
- **Local model server** (Ollama, LM Studio or similar): the assistant and Mail.

Each row checks its tool when you open the section, without using any of your plan, and shows:

- **Ready**, **Needs attention**, **Not installed**, or for the local server **Not running**.
- The tool's **Version**, where it is **Installed at**, and who it is **Signed in as** where the tool says (your email and plan for Claude Code and Codex, your Google account for Gemini CLI). Antigravity CLI and Copilot CLI keep their sign-in in your computer's keychain, so only **Test** can check it. For the local server, its **Address** and how many models it **Has**.
- What is wrong, in red, with a way to fix it: **Install…** (see below), **Install page…** to open the tool's own install page, and a command such as `claude auth login` with **Copy**, to paste into a terminal. Ariadne refuses a tool set up with an API key; the row says so and how to sign in with your subscription instead. For Copilot CLI that includes models you added yourself with `/model` (its own `providers.json`), since those use your own keys rather than your Copilot subscription.

### Install or update a tool

A tool that isn't on your computer yet has an **Install** button in its row, such as **Install Codex…**. When a newer version is out, the row shows **Update to** and the version, such as **Update to 0.180.0…**.

1. Choose the button. The row says which method it uses and shows the exact command it will run, and where the tool will go. Nothing runs yet.
2. Choose **Install** (or **Update**) to go ahead, or **Cancel**.

   ![Gemini CLI's row, saying what installing it will run](/shots/ai-install.png)

3. While it works, the row shows the installer's latest line, and **What the installer printed** shows all of it. When it is done, the row says which version is installed and checks the tool again. The next step is signing in: the keyboard lands on the **Sign in** command's **Copy**.

Ariadne only uses each company's own method: Anthropic's installer for Claude Code and OpenAI's for Codex, which both go in your own user folder, and Google's npm package for Gemini CLI. Gemini CLI needs Node.js 20 or later. Ariadne never asks for admin rights: if npm would need them on your computer, or a program the installer needs is missing, the row says why and gives the command to **Copy** and run in a terminal instead. If an install fails, the row says so and opens what the installer printed. Antigravity CLI, Copilot CLI and the local model server keep their **Install page…** link for now; Copilot CLI's row offers `copilot update` to **Copy** instead.

To tell when an update is out, Ariadne asks npm for each tool's newest version, at most every few hours. That request sends nothing about you.

**Test** asks the tool for one word, the same way the assistant asks it, and says what it answered and how long it took, or why it failed. It uses a little of your plan (Claude Code asks its smallest model). Antigravity CLI isn't asked anything: its test starts it and checks it can open a session, which also shows whether it is signed in. **Check again**, beside **Connections**, checks every tool once more after you install or sign in to one. The **Get started** checklist on Home and the assistant's **Model** menu show what the last check found, so all three always agree.

The same model can come through more than one connection, so every model menu lists models under the connection they run through, and shows the one you picked with it, such as **Claude Opus 5.5 · Claude Code**. Under each connection, **Name in model pickers** lets you call it what you like, such as "Work Claude". Press Enter or click away to save; the new name shows in every model menu and in agent runs. Clear the field to go back to the tool's own name.

### More than one account of a tool

You can sign in to Claude Code, Codex or Gemini CLI with more than one account, such as a personal and a work one, and use both side by side. Each extra sign-in is its own connection.

1. Under the list, choose **Add connection…**.
2. Pick the **Tool**, give it a **Name** such as "Work", and choose **Add**. Leave **Sign-in folder** empty and Ariadne makes a folder for its sign-in; or give the full path of a folder you already sign in from, such as `~/.claude-work`.
3. The new row shows **Sign in** with a command such as `CLAUDE_CONFIG_DIR='…' claude auth login`. **Copy** it, run it in a terminal and sign in with the other account, then choose **Check again**. The row shows who it is signed in as.

![A second Claude Code connection, signed in to a work account](/shots/ai-connections.png)

The connection then shows under its name in the **Agent** menu of a [new run](/use/agent-runs#agents-you-can-use) and in the assistant's [Model](/use/assistant#models) menu. A run stays on the connection it started on, replies too. Your first sign-in of each tool works as before.

**Remove connection** (press it twice) removes one you added. For a folder Ariadne made, it signs the tool out there first and deletes the folder; a folder you gave stays as it is. It waits while a run is working on that connection. Antigravity CLI keeps one Google sign-in per computer, and Copilot CLI one GitHub sign-in, so neither has a second connection; use Gemini CLI for a second Google account. Ariadne never stores your sign-in: each tool keeps it in its folder, and backups leave it out.

**Default model** sets what [Mail](/use/mail), and [projects](/start/projects#choose-a-project-s-ai-model) without a model of their own, use:

- **Runs on**: **Claude Code** for your Claude subscription, or **Local model server** for a model server such as Ollama or LM Studio. For a local server, fill in its **Model server address** and press **Save and check** to list its models. For the assistant to change pages and tasks, pick a model that supports tools, such as `qwen3:8b`.
- **Model**: which of its models.

If an older version of Ariadne had saved API keys, it deletes them when it updates and says so here once.

## Agents

**Queued runs at a time** sets how many [queued agent runs](/use/agent-runs#queue-and-review) work at once, from 1 to 5 (2 by default). A queued run waits its turn, then works on a new Git branch in its own copy of the folder.

**Improve Ariadne…** opens [Improve Ariadne](/use/agent-runs#improve-ariadne).
