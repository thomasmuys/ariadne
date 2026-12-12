# General

## Appearance

**Theme** picks **Light**, **Dark** or **Follow system**, which follows your operating system's light or dark mode. The whole window and the quick capture box change at once.

![Settings › Appearance with an installed page font](/shots/settings-appearance.png)

**Accent** is the colour of links, the focus ring, the current place and the main button in each view. **Monochrome**, the default, is near-black in Light and near-white in Dark; **Indigo**, **Blue**, **Violet**, **Orange** and **Rose** colour them instead. Each accent gets a lighter or darker shade where it needs one, so its text stays readable in both themes.

**Contrast** is **Standard** or **High**. High makes text, secondary text and lines stand out more from the background, which helps on a dim screen or in bright light.

Accent, contrast and page font change every open window and the quick capture box at once, and stay after you restart Ariadne. To switch from the keyboard, press Ctrl+K (Cmd+K on macOS) and type `accent` or `contrast`: **Switch accent to Indigo** and **Turn on high contrast** are there too.

**Text size** sets the body text of pages and task descriptions to **Small**, **Standard** or **Large**. Standard follows the page font. Press Ctrl+K and type `page text size` to switch.

You can ask the assistant or an agent to check or change your theme, accent, contrast, text size, page font or [meeting notifications](#notifications). Try “Switch to dark mode and make page text large.” Every window updates at once. Choose **Undo** under the assistant’s reply to take back one change. If you’ve since made a different choice for that setting, Ariadne keeps it.

**Page font** is the typeface of what you write: a page's title and text, and a task's description. **Sans**, the default, is Inter, the same typeface as the rest of Ariadne. **Serif** is Georgia, a classic reading face, a little larger. **Mono** is your computer's code font, where every letter takes the same width. **Installed** opens a list of every font on your computer: pick one and pages use it at once, in every window. Choosing **Installed** again later goes back to the font you picked last. If you choose a font on one computer and open Ariadne on another that doesn't have it, pages show Inter until you install it. Press Ctrl+K and type `write pages` for **Write pages in Serif** and the others.

The greys behind everything are calm and warm in both themes. The interface uses the Inter typeface, which comes with Ariadne, so it looks the same on every computer.

Menus, the search box, dialogs and the assistant's panel fade in with a short, quiet movement, and buttons soften as you point at them. Nothing waits for it: you can type the moment a menu opens. If your operating system is set to reduce motion (on Windows, **Settings › Accessibility › Visual effects › Animation effects**), Ariadne turns all of it off.

## Background

On Windows, closing Ariadne's window doesn't quit it: Ariadne keeps running in the notification area, the icons next to the clock, so task reminders, scheduled and working agent runs, mail, scheduled mail and backups keep going. The first time you close the window, a notification says so; click it to come here.

- **Click the Ariadne icon** next to the clock to bring the window back as you left it. Starting Ariadne again from the Start menu or the taskbar, or pressing the quick capture shortcut (**Alt+Shift+Space**), works too.
- **Right-click the icon** for **Open Ariadne**, **Quick capture**, **Pause notifications**, **Settings** and **Quit Ariadne**.

The icon shows what needs you without opening the window:

- A **red dot** means an agent run is waiting for your answer, or an update is ready. A **grey** icon means Ariadne's background service is restarting; it turns back by itself within a few seconds.
- **Point at the icon** for the same in one line, such as _Ariadne · Fix the login form needs you · next reminder 14:30_.
- **Right-click** and the menu starts with that status: a line for each run that waits on you (**Fix the login form needs you**; click it to open the run), how many agent runs are working and when the next [task reminder](/use/tasks#reminders) comes, and **Restart to update to build 250** when an update is ready. Nothing downloads until you click it.
- **Pause notifications** holds every notification back for **1 hour**, **until tomorrow 08:00** or **until I turn them back on**. What comes meanwhile shows when the pause ends. While paused, the menu says until when and offers **Resume notifications**. The same choice is in [Notifications](#notifications).
- Windows 11 puts new icons in the hidden area at first, behind the **^** arrow. To keep Ariadne's icon next to the clock, drag it onto the taskbar, or turn it on in Windows **Settings › Personalization › Taskbar › Other system tray icons**.

**When I close the window** picks what closing the last window does: **Keep running in the tray** (the default) or **Quit Ariadne**. Closing one of several windows always just closes that one.

To quit for real, choose **Quit Ariadne** in the icon's menu or the app menu (☰), press **Ctrl+Q**, or press Ctrl+K and type `quit`. If agent runs are still working, Ariadne asks first: **Keep running in the tray** (**Don’t quit** while a window is open) stays as you were, **Quit anyway** stops them, and you can resume them later from Agent runs. Ctrl+K › **Close to the tray** hides every window at once.

### Start with Windows

**Start Ariadne when I sign in to Windows** (off until you turn it on) has Windows start Ariadne each time you sign in, so reminders, scheduled agent runs and mail are going before you open it. With **Start in the tray, without a window** (on by default), it starts quietly in the notification area: click its icon, or press the quick capture shortcut, when you need it. Turn that off to have its window open at sign-in instead. Ctrl+K › **Turn on Start with Windows** and **Turn off Start with Windows** do the same as the first setting.

Windows lists Ariadne in its own **Settings › Apps › Startup** too. If you turn it off there (or in Task Manager), Ariadne says so under the setting, with an **Open Startup apps** button to turn it back on; Ariadne never turns it on again by itself. If you move or reinstall Ariadne in another folder, the next start points Windows at the new copy. Uninstalling Ariadne takes it out of the startup apps.

After an update, Ariadne comes back the way it was: in the tray if no window was open when it updated, with its window otherwise. The same holds when a new build fails to start and Ariadne goes back to the one you had; a notification then says so, and clicking it opens Settings › Updates.

**Right now** says since when Ariadne has been running, how many agent runs are working and about how much memory Ariadne uses, with a **Quit Ariadne** button.

While the window is closed, Ariadne keeps it ready for about ten minutes, so it comes back at once. After that it lets the window go to save memory, keeping your place, and opening it again takes a second. A tab that is playing sound keeps it until the sound stops. Signing out of Windows or shutting down quits Ariadne without asking.

On a Mac, Ariadne already keeps running when you close its window, as Mac apps do; on Linux, closing the last window quits it.

![Settings › Background](/shots/settings-background.png)

## Notifications

**Notify me when an agent run needs me or finishes, for task reminders and before meetings** turns on desktop notifications for [agent runs](/use/agent-runs#notifications) that ask for permission or end while you are in another view, for [task reminders](/use/tasks#reminders) when they come due, and [before meetings](/use/calendars#before-a-meeting). Turned off, reminders and meetings still pass their time, without a notification.

**Pause notifications** holds every notification back for a while: **For 1 hour**, **Until tomorrow 08:00** (**Until 08:00** before 8 in the morning) or **Until I turn them back on**. Notifications that come meanwhile show when the pause ends, except a meeting's once it has started, and a run's once it is back at work. **Off** ends the pause at once. A pause holds after a restart. The tray icon's menu has the same choices, and Ctrl+K has **Pause notifications for 1 hour**, **Pause notifications until 08:00**, **Pause notifications until I turn them back on** and **Resume notifications**.

**Notify before meetings** picks how long before each meeting in your calendars its notification comes: **1**, **5** (the default), **10** or **15 minutes before**, or **Off**. Every window follows the choice at once.

![Settings › Notifications with Notify before meetings](/shots/settings-notifications.png)

## Quick capture

**Open quick capture** opens the [quick capture](/use/home#quick-capture) box. The shortcut that opens it from any app is **Alt+Shift+Space** (Control+Shift+Space on macOS, with the ⌃ key, not ⌘) until you change it:

- **Change**, then press the new shortcut with Ctrl, Alt or the Windows key held. Escape cancels.
- **Turn off** removes the shortcut; **Set one** adds one again.

If another app already uses the shortcut you pick, Ariadne says so and keeps the old one.

## Keyboard shortcuts

Shows the same sheet as **Ctrl+/**: every shortcut, by area. **Change** on the quick capture line brings you back to Quick capture. See [Keyboard shortcuts](/reference/shortcuts).

## Projects

Every setting of a project is here, one project at a time. Pick the project at the top under **Project**; archived projects are listed last, marked _(archived)_. Settings opens on the project you are working in. To get here on a project, right-click its tile in the rail and choose **Edit project…**, choose **Edit project** on its [home](/start/projects#project-home), choose **Settings** next to it in Projects (**+** in the rail), or press Ctrl+K and type `project settings`.

![Settings › Projects on Ember Run, with its name, description, tile and folders](/shots/settings-projects.png)

- **Name and tile**: the project's **Name** and an optional one-line **Description** that agents see when they list projects (Enter or leaving the field saves it, Escape puts it back), its **Icon** (click the tile to pick an emoji, or **Remove icon** for its first letter) and its **Tile colour** in the rail. See [Give a project an icon and a colour](/start/projects#give-a-project-an-icon-and-a-colour).
- **Folders**: the folders on your computer the project links, where its agent runs work. **Link folder…** adds one; **Unlink** removes one, with **Undo** in the notice. A folder that isn't on this computer is marked **Not found**. **Add repository…** clones a repository from its address into a new folder as the project's identity and links it; while it clones, and after it failed, it shows here with its progress, **Cancel**, its fix and **Dismiss**, and a cloned folder says where it came from and its default branch. See [Link folders](/start/projects#link-folders) and [Clone a repository](/start/projects#clone-a-repository).
- **Repository instructions**: each repository of the project's linked folders, with its own instruction files (`CLAUDE.md`, `AGENTS.md` and the files they import). Tick **Follow in chats** to have chats in the project follow them; **Save as AGENTS.md…** writes the project's Instructions page into the repository's `AGENTS.md`; **Use the repository's file only** stops sending the Instructions page. See [Repository instructions](/start/projects#repository-instructions).
- **Memory**: **Use my Memory in this project**, whether the project's chats and runs also get your own Memory page beside the project's, and how much the project's Memory page holds. See [Memory](/start/projects#memory).
- **Shared files**: the folder you and every agent in the project read and write. **Make a shared folder** makes one in _Documents › Ariadne_, **Choose a folder…** shares one you have; once there is one, **Open folder**, **Change…** and **Stop sharing** (the folder and its files stay), and **Search inside shared files**, on at first, so search finds words inside its text files. A folder that isn't there any more says **Folder not found**, with **Make it again** and **Find it…**. See [Shared files](/start/projects#shared-files).
- **AI and identity**: the **AI model** the assistant and Mail start with in the project, and the **Identity** its runs and replies sign in as. See [Choose a project's AI model](/start/projects#choose-a-project-s-ai-model) and [Choose who a project works as](/start/projects#choose-who-a-project-works-as).
- **Cloud runs**: whether the project may send Claude Code runs to claude.ai and Codex runs to Codex Cloud, each with its own tick, since they send your work to different companies. A cloud run's prompt, the project's GitHub repository and the run's conversation go to Anthropic (Claude Code) or OpenAI (Codex) and are kept there. A project asks the first time you start a [cloud run](/use/agent-runs#run-in-the-cloud) with that agent; untick it to stop, or tick it to skip that question.
- **Archive or delete**: **Archive project** takes a finished project out of the rail, the lists, Home and search, with **Undo** in the notice; on an archived project it reads **Restore project**. **Delete project** (press it twice) deletes the project; its pages and tasks stay, in no project, and its folders are only unlinked. It removes the project’s [run working copies](/settings/ai#working-copies) and loses uncommitted changes in them. Use **Keep branch** on any work you want to save first.

Changes show at once in the rail, the project's home and every other window. While Ariadne's background service is restarting, the fields are greyed out and say so.
