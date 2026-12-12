# General

## Appearance

**Theme** picks **Light**, **Dark** or **Follow system**, which follows your operating system's light or dark mode. The whole window and the quick capture box change at once.

![Settings › Appearance with an installed page font](/shots/settings-appearance.png)

**Accent** is the colour of links, the focus ring, the current place and the main button in each view. **Monochrome**, the default, is near-black in Light and near-white in Dark; **Indigo**, **Blue**, **Violet**, **Orange** and **Rose** colour them instead. Each accent gets a lighter or darker shade where it needs one, so its text stays readable in both themes.

**Contrast** is **Standard** or **High**. High makes text, secondary text and lines stand out more from the background, which helps on a dim screen or in bright light.

Accent, contrast and page font change every open window and the quick capture box at once, and stay after you restart Ariadne. To switch from the keyboard, press Ctrl+K (Cmd+K on macOS) and type `accent` or `contrast`: **Switch accent to Indigo** and **Turn on high contrast** are there too.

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
