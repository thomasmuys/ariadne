# Install and update

Ariadne is a desktop app. Each change that is merged produces a new Windows build, published on the [Releases page](https://github.com/thomasmuys/ariadne/releases).

## Windows

1. Open the [Releases page](https://github.com/thomasmuys/ariadne/releases) and download `Ariadne-Setup-0.1.N.exe` from the newest build.
2. Run it. The installer is not signed yet, so Windows SmartScreen may warn you: choose **More info**, then **Run anyway**.
3. Ariadne installs for your user only, adds a Start menu entry and a desktop shortcut, and opens.

You install by hand only once. After that, Ariadne updates itself.

To have Ariadne start each time you sign in to Windows, ready in the notification area next to the clock, turn on **Start Ariadne when I sign in to Windows** in [Settings › General › Background](/settings/general#start-with-windows).

## Updates

Ariadne checks for a newer build every 30 minutes while it runs, and when you come back to its window if the last check was more than 10 minutes ago. When one is available:

1. Open **Settings › Ariadne › Updates**.
2. Check the line under the new build: it says how large the update is (usually a few MB, since only what changed downloads) and whether your drive has room for it. Below it, **New since build N** lists what each build since yours changed.
3. Choose **Update now**. Ariadne saves your work, closes, installs the new build and opens again, with its window the size and place you left it, maximized or full screen if it was. If no window was open, it comes back in the notification area instead.

Agent runs keep working during an update: their work finishes on the old build in the background. If a new build fails to start, Ariadne goes back to the build you had within a few minutes and says so in a notification and in **Updates**.

After an update, the **Settings** button shows a dot until you open **Settings › Ariadne › What's new**, which marks the builds that are new since the one you had. See [What's new](/reference/whats-new) for the full list.

## macOS and Linux

There is no published build for macOS or Linux yet. You can build one from the source:

```sh
git clone https://github.com/thomasmuys/ariadne.git
cd ariadne
pnpm install
pnpm --filter @ariadne/desktop package
```

This needs Node 24 and pnpm 10, and puts the app for your system, as a folder you can run it from, in `apps/desktop/dist/`. To run it without packaging, use `pnpm --filter @ariadne/desktop dev`.

## Uninstall

Uninstall Ariadne from **Windows Settings › Apps**. This removes the app, its background service and its update files, and takes Ariadne out of the apps Windows starts when you sign in. Your workspace in `%USERPROFILE%\.ariadne` is kept, so a reinstall finds all your pages again. See [Where your data lives](/reference/data).

## Next

[First start](/start/first-start) walks you through setting Ariadne up.
