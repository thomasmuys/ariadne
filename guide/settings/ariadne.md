# Ariadne

## Help

This guide, built into the app. It matches the version you run and works offline.

![Settings > Help, with the guide's contents](/shots/help.png)

- Open it with **F1**, from **Settings > Help**, or with Ctrl+K: type **help** and a topic, such as **Help: Tasks and boards**.
- **Search help** finds pages and sections by their words. Press Enter to open the first one.
- Links to other pages stay in Help; **Back** returns to the page before, or to the contents. Links to websites open in a [browser](/use/browser) tab, or in your default browser if you chose that in [Settings > Browser](/settings/apps#browser).
- A page about a view or setting has a button at the top that opens it, such as **Open Settings: Backups**.

## Tips

Ariadne shows a tip only after you do something it could make quicker. For example, after you open pages from the sidebar a few times, a small card at the bottom of the sidebar suggests Ctrl+K. Each tip shows once you put it away, and a tip about something you already use never shows.

- A tip shows only where it applies: a tip about writing pages shows on a page, a tip about Mail in Mail. If you go somewhere else before you put it away, it goes too and comes back the next time you are there. Tips about keys that work everywhere, such as Ctrl+K, show in any view.
- The card sits at the bottom of the sidebar, so it never covers what you are working on. While the sidebar is hidden, tips wait.
- On the card, **Learn more** opens the matching page of [Help](#help), and **Got it** puts the tip away. Press Tab to reach these buttons, and Escape on them to put the tip away. If you do what it suggests while it shows, it says so and goes away by itself.
- **Show tips** sets how often: **When they help, at most one a day**, **Less often, at most one a week**, or **Never**.
- **All tips** lists every tip with where it stands: **Not shown yet**, **Shown** or **You use this**. **Learn more** opens its page of Help.
- **Show tips again** lets tips you have seen show once more, one at a time.

## What's new

Every build of Ariadne since the v2 start, newest first, each with what it changed, grouped under **New** (something to try), **Improved** (something that works better) and **Fixed** (something that was wrong). Changes that only affect how Ariadne is built are counted on one line. **By build** at the top lists every build on its own; **By day** puts together everything that changed on one day, so you can see a busy day at a glance. Ariadne remembers the one you used last. In a wide window, the **timeline** beside the list shows every day and its builds, with small bars for how many new, improved and fixed changes each has; click a day or build to jump there (or Tab to it and use the arrow keys and Enter). After an update, the **Settings** button shows a dot and the builds (or days) that are new since the one you had carry a **New** label; opening the section clears the dot. The same list is in this guide under [What's new](/reference/whats-new).

## Diagnostics

What Ariadne uses of your computer now, and a log of what went wrong, or was slow, in Ariadne over the last week, so you can see why something isn't working, or share it when you ask for help. It lists problems from Ariadne's background service (the host), from the app and from its windows: an agent run or a backup that failed, mail or a calendar that could not be checked, an update that went wrong.

### Memory and CPU

![Settings > Diagnostics, with Memory and CPU above the log](/shots/diagnostics.png)

At the top, a table shows how much memory and CPU each part of Ariadne uses, updated every 2 seconds while you look at it, with the total at the bottom. CPU is a share of your whole computer, as Windows' Task Manager shows it; it reads **…** for a moment after the section opens. Memory counts what each part has in use, including memory it shares with other programs, so it can read a little higher than Task Manager's default column.

- **Windows**: Ariadne's windows and what they show.
- **Web pages**: tabs in the [Browser](/use/browser), artifacts and other embedded pages, with how many there are.
- **Background service**: the host, which keeps your workspace, search and agents, and keeps running while windows are closed.
- **Agent runs and tools**: programs the background service started, such as agent runs, their tools and Git, with how many there are.
- **Graphics**: what Ariadne uses to draw on screen. Your computer doesn't report a separate GPU load for one app, so this is the graphics process's memory and CPU.
- **App**: the app itself and its helpers.

While the background service is not connected, its two parts are left out and the section says so. The same total shows in the [status panel](/start/first-start#see-the-app-s-status) beside the rail's status icon, and **Show memory and CPU use** in Ctrl+K opens this table.

Ask the [assistant](/use/assistant) “What’s using the most memory in Ariadne?” It can check the same figures and tell you when it took the reading, even with Settings closed. Connected agents can do this too with `app_resource_use`.

### Log

- Entries are newest first, each with its time, **Error**, **Warning**, **Info** or **Slow**, where it comes from (such as **backups**, **runs**, **app** or **window**) and what happened. Click one to see its details, such as the error and the run it belongs to.
- **Show** picks **Errors only**, **Warnings and errors** (the default), **Slow** or **Everything**. **Source** shows one source, and the search field finds words in the messages and details.
- **Slow** lists what took longer than it should on your computer, each marked **Slow**, so a slowdown can be found and fixed even when it only happens with your projects:
  - a view or page that took over 300 ms to open, such as "Opening Tasks took 420 ms" (source **window**)
  - long pauses while you typed or scrolled, added up every few seconds, such as "3 long frames while typing in a page, longest 180 ms", with the part of Ariadne that took longest
  - a request to Ariadne's background service that took over 200 ms, by its name only (source **host**); requests that wait on the internet, an AI or another program by design, such as sending mail or asking the assistant, are left out
  - a start of the background service that took over a second, with how long each step took

![Settings > Diagnostics showing only what was slow](/shots/diagnostics-slow.png)

- Like the rest of the log, slow entries leave out what you were working on and stay on your computer. Each source keeps at most 20 a minute, so a slow minute never crowds out an error.
- **Show older** lists the next hundred entries. **Refresh** looks again.
- **Copy entry** copies one entry, **Copy shown** the entries listed, and **Export…** saves every entry that matches the filters to a text file, or a JSON file if you name it `.json`.
- Secrets are never kept: passwords, tokens, keys, cookies and the secret parts of links are replaced by their kind and size, such as `[secret, 32 chars]`. So are the text of your pages and mail, titles and prompts when Ariadne logs them, and e-mail addresses show as `[e-mail]`. An error message can still name a page or quote a few words, so look over an export before you share it.
- The log is kept in `.ariadne/logs/` for a week, at most a few megabytes, so it survives a restart or a crash.
- Agents you connect over MCP can read the same log with the `recent_diagnostics` tool (see [Connect agents over MCP](/reference/mcp)), to see what went wrong, or what was slow, before they fix it. They can't change it.

## Updates

- **Status**: whether the app is connected to its background service (the host), the same as the [status icon](/start/first-start#see-the-app-s-status) in the rail. If agent access could not start, for example because another program holds its port, it says so here.
- **Build**: the build you run, and its update:
  - **Check for updates** looks now; Ariadne also checks every 30 minutes.
  - When a newer build is available, the line under it says how large the download is, roughly how much room the installed build takes, and whether there is enough free space on your drive. Ariadne downloads only what changed since your build, usually a few MB, and the line says so, for example "2.5 MB download (only what changed)". When it can't (your build's copy of its installer is missing), it downloads the whole installer, about 150 MB.
  - **Update now** checks the free space once more, then downloads and installs the newer build and restarts. While a download runs, its progress shows here, with how much it downloads, for example "Downloading build 437… 40% of 2.5 MB".
  - If the drive is too full, nothing downloads. The line says how much space the update needs and how much is free, for example "needs 460 MB, 180 MB free on C:". Free up some space, then choose **Check again**.
  - **Restart to update** installs a build that is already downloaded.
- **New since build N**: while an update is available, downloading or ready, every build between the one you run and the one on offer, newest first, with what each changed. Ariadne reads this from the new build's release. Offline, it says it can't load the changes and tries again the next time you open **Updates**; the update itself works either way.
- **See what's new** opens [What's new](#what-s-new).

See [Install and update](/start/install#updates).
