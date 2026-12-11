# Usage

**Usage** in the sidebar, under Agent runs, shows how much AI work you did and what it would have cost at API prices: in total, per tool and per day. Your subscriptions bill nothing per token, so this is what the work is worth, not what you paid.

![Usage over the last 30 days, at API prices, with a row per tool and a daily chart](/shots/usage.png)

From anywhere, press **Ctrl+K**, type **usage** and choose **Open Usage**, or **Show usage for the last 7 days**, **Break down usage by project** and the like to open it on a range or a breakdown.

## What it shows

- **The range** at the top right: the last **24 hours**, **7 days**, **30 days** or **90 days**. It opens on 30 days.
- **Cost** or **Tokens** beside it: whether the big number, the tools and the chart count in dollars at API prices or in tokens.
- **The big number**: the total for the range, with the tokens (or the cost) and how many sessions spent them. A session is an agent run, a chat, or a session of the tool's own.
- **A row per tool** (Claude Code, Codex, Gemini CLI, Antigravity CLI, Copilot CLI, a local model): its sessions, its cost or tokens, and its share of the whole, with a bar.
- **The chart**: a bar per day (per hour for the last 24 hours), split by tool, each in its colour. Point at a bar to see each tool's part and the total.
- **Totals**: every token processed, cached input (what was read from the prompt cache, and its share of all input), uncached input, output (with the part the model spent reasoning) and how much the cache saved at API prices.
- **Tokens by type**: input, cache read, cache write and output, as parts of one bar.

Ariadne remembers the range, **Cost** or **Tokens**, the filters and the breakdown you chose, also after a restart. The figures update by themselves while a run or a chat works.

## Filters

Under the title, **Everywhere** or **Ariadne only** chooses whether work with your AI tools (Claude Code, Codex, Gemini CLI, Antigravity CLI and Copilot CLI) you did outside Ariadne on this computer (in a terminal or another app) counts, or only the runs and chats you started in Ariadne. It shows while [Settings › Usage](/settings/ai#use-outside-ariadne) counts use outside Ariadne. Outside sessions show under the project whose linked folder they worked in, and under the account whose sign-in folder they were logged in; in **Top runs** they read as the tool's session, such as **Claude Code session** or **Copilot CLI session**. **Ctrl+K** › **Count only usage in Ariadne** or **Count usage everywhere on this computer** switch it from anywhere.

**Project**, **Tool** and **Account** narrow everything below them, the big number, the tools, the chart and the breakdown, to one project (or **No project**, for work outside any), one tool, or one account. An account is a sign-in of a tool, named as in [Settings › AI](/settings/ai). Each menu lists what spent something in the range. **Clear** shows everything again. If nothing in the range matches, Usage says so, with **Clear filters**.

## Breakdown

At the bottom, **Breakdown** lists where the usage went, a row per:

- **Model**: each model, with the tools that ran it. A model without a price shows **Unpriced**.
- **Project**: each project, with how many tools and sessions worked in it.
- **Tool**: each tool, with its sessions.
- **Account**: each account, with its tool and sessions.
- **Day**: each day with usage, newest first (each hour, for the last 24 hours).
- **Top runs**: the 50 agent runs and chats that cost the most (or took the most tokens, under **Tokens**), with their project.

Each row has its cost at API prices, its share of the whole and its tokens, with a bar. Click a project, tool or account to see only its usage, by model; click a run or a chat to open it.

![The breakdown by project, under Totals and Tokens by type](/shots/usage-breakdown.png)

**Copy as CSV** copies the rows shown, with every type of token, to paste into a spreadsheet. **Ctrl+K** › **Copy usage breakdown as CSV** does the same.

Usage counts every agent run and every answer from the assistant made in Ariadne, the answers Ariadne asks for itself (**Ask AI** rewrites on a page, and Mail's triage, summaries and reply drafts), and work with the AI tools done outside it (see [Settings › Usage](/settings/ai#use-outside-ariadne)). Ask AI and Mail count under their tool, model, project and account, but in no session, so they don't show in **Top runs**. A turn you stopped, or one that failed, still counts what it spent. A tool that didn't say how many tokens a turn took counts the turn but no tokens, with its cost when the tool told one.

## Prices

The line under the header says where the prices come from and when they were updated; click it to open [Settings › Usage](/settings/ai#usage), where **Refresh prices** gets the newest ones. A new price list prices everything again, so the figures change with it.

A model the list has no price for counts its tokens but no cost: when none had a price, the cost reads **Unpriced**, and a line under the tools says how many tokens were left out. A model on your own computer reads **Local** and costs nothing.

## With the keyboard

Tab to the chart and press **←** or **→** to read each bar, **Home** or **End** for the first or the last, and **Esc** to let go. Screen readers also get the chart's numbers as a table.

If there was no AI work in the range, Usage says so, with **Open agent runs** to start some. If the figures can't be loaded, it says why, with **Try again**.
