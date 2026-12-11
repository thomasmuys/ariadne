# Usage

**Usage** in the sidebar, under Agent runs, shows how much AI work you did and what it would have cost at API prices: in total, per tool and per day. Your subscriptions bill nothing per token, so this is what the work is worth, not what you paid.

![Usage over the last 30 days, at API prices, with a row per tool and a daily chart](/shots/usage.png)

From anywhere, press **Ctrl+K**, type **usage** and choose **Open Usage**, or **Show usage for the last 7 days** and the like to open it on a range.

## What it shows

- **The range** at the top right: the last **24 hours**, **7 days**, **30 days** or **90 days**. It opens on 30 days.
- **Cost** or **Tokens** beside it: whether the big number, the tools and the chart count in dollars at API prices or in tokens.
- **The big number**: the total for the range, with the tokens (or the cost) and how many sessions spent them. A session is an agent run, a chat, or a session of the tool's own.
- **A row per tool** (Claude Code, Codex, Gemini CLI, Antigravity CLI, Copilot CLI, a local model): its sessions, its cost or tokens, and its share of the whole, with a bar.
- **The chart**: a bar per day (per hour for the last 24 hours), split by tool, each in its colour. Point at a bar to see each tool's part and the total.
- **Totals**: every token processed, cached input (what was read from the prompt cache, and its share of all input), uncached input, output (with the part the model spent reasoning) and how much the cache saved at API prices.
- **Tokens by type**: input, cache read, cache write and output, as parts of one bar.

Ariadne remembers the range and **Cost** or **Tokens** you chose, also after a restart. The figures update by themselves while a run or a chat works.

Usage counts every agent run and every answer from the assistant made in Ariadne. A tool that didn't say how many tokens a turn took counts the turn but no tokens.

## Prices

The line under the header says where the prices come from and when they were updated; click it to open [Settings › Usage](/settings/ai#usage), where **Refresh prices** gets the newest ones. A new price list prices everything again, so the figures change with it.

A model the list has no price for counts its tokens but no cost: when none had a price, the cost reads **Unpriced**, and a line under the tools says how many tokens were left out. A model on your own computer reads **Local** and costs nothing.

## With the keyboard

Tab to the chart and press **←** or **→** to read each bar, **Home** or **End** for the first or the last, and **Esc** to let go. Screen readers also get the chart's numbers as a table.

If there was no AI work in the range, Usage says so, with **Open agent runs** to start some. If the figures can't be loaded, it says why, with **Try again**.
