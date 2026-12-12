# Usage

**Usage** in the sidebar, under Agent runs, shows how much AI work you did and what it would have cost at API prices: in total, per tool and per day. Your subscriptions bill nothing per token, so this is what the work is worth, not what you paid. Its **Limits** tab shows how close each subscription is to its limits.

![Usage over the last 30 days, at API prices, with a row per tool and a daily chart](/shots/usage.png)

From anywhere, press **Ctrl+K**, type **usage** and choose **Open Usage**, or **Show usage for the last 7 days**, **Break down usage by project** and the like to open it on a range or a breakdown.

## What it shows

- **The range** at the top right: the last **24 hours**, **7 days**, **30 days** or **90 days**. It opens on 30 days.
- **Cost** or **Tokens** beside it: whether the big number, the tools and the chart count in dollars at API prices or in tokens. **Limits** shows your plans' limits instead (see [Limits](#limits)).
- **The big number**: the total for the range, with the tokens (or the cost) and how many sessions spent them. A session is an agent run, a chat, or a session of the tool's own.
- **What the plans cost**, under the big number on **Cost**, once you entered a plan price (see [Plans](#plans)).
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

## Plans

Usage can set what your AI work would have cost at API prices beside what your subscriptions cost. In [Settings › Usage › Plan prices](/settings/ai#plan-prices), type what each account's plan costs per month, in dollars. **Ctrl+K** › **Set what your AI plans cost** takes you there, and so does **Plan prices** beside the line once a price is set.

On **Cost**, a line under the big number then reads, for example, **$3,032.41 of API use this month on $300.00 of plans, 10.1× what they cost**: the use of this calendar month so far, from the 1st, whatever range is chosen at the top, next to the monthly prices of the plans added up.

- It follows the filters: with **Tool** or **Account** chosen, it counts only that tool's or that account's use and plans; with **Ariadne only**, only the work done in Ariadne, though the plans cover work anywhere. A project has no plan of its own, so the line hides while a **Project** is chosen.
- An account without a price counts in neither: its use is left out of the month's figure, as is use by an account Ariadne doesn't know. With no price at all there is no line.
- A price you change shows at once, in every window, and prices are kept after a restart.

## Limits

**Limits**, beside **Cost** and **Tokens**, shows how much of each plan's usage windows your Claude and Codex accounts have used, as the tools themselves report it. Ariadne reads no passwords or sign-in tokens for this.

![The Limits tab, with a card per account and the limits reached in the last 30 days](/shots/usage-limits.png)

- **A card per account**: the tool, the account as named in [Settings › AI](/settings/ai) and its plan where the tool says it, and when the tool last reported (**as of 16:58**). Each window has a bar, how much of it is used and when it starts over: Claude's **Five hours**, **Week** and its weekly limits per model (**Week, Opus**), Codex's **Five hours** and **Week**. A bar at 80% or more turns amber, and a limit you reached turns red. Once a window has reset, its bar empties and reads **Reset today 18:30** until the tool reports again.
- Claude Code reports its windows with every agent run, chat and Ask AI answer. Codex reports them while it works, and Ariadne asks it again each time you open the tab, at most once a minute per account. An account that spent tokens lately but hasn't reported yet says so. If Codex can't be asked (it isn't signed in with ChatGPT, say), its card says why.
- **Gemini CLI, Antigravity CLI and Copilot CLI** don't report limits: one card says so, with what they used over the last five hours and the last 7 days.
- **Limits reached** lists each time a limit was reached in the range (the range at the top applies here too): the account, the window, when, how long until it reset (**Until today 18:30** while it lasts), and how many agent runs it stopped.

The values are kept, so they show after a restart too, with how old they are. **Ctrl+K** › **Show usage limits** opens the tab from anywhere.

An agent run a limit stopped says so in its header: **Usage limit reached: Five hours. Resets today 18:30; reply then to continue.**

## Ask the assistant

The [assistant](/use/assistant) reads the same numbers, so you can ask "What did I spend on Codex this week?" or "Which project used most tokens this month?" and get what Usage shows for those filters: the total, each tool, a breakdown by model, project, tool, account or day, or the runs and chats that used most, and your plans' prices next to this month's use. Ask "How close am I to my Claude limit?" for the Limits tab's windows and when they reset. Agents you connect over MCP can check the same with the `usage_summary` and `usage_limits` tools (see [Connect agents over MCP](/reference/mcp)), for example before starting long work. Both only read.

## With the keyboard

On the Limits tab, each bar reads to a screen reader as its window, how much is used and when it resets.

Tab to the chart and press **←** or **→** to read each bar, **Home** or **End** for the first or the last, and **Esc** to let go. Screen readers also get the chart's numbers as a table.

If there was no AI work in the range, Usage says so, with **Open agent runs** to start some. If the figures can't be loaded, it says why, with **Try again**.
