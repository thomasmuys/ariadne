# Backups and restore

Ariadne can copy your whole workspace to a folder every day, such as a folder on a NAS or a synced drive.

## Turn on backups

1. Open **Settings › Data › Backups**.
2. Choose **Choose folder…** and pick a folder. Ariadne makes the first backup at once, named `ariadne-<date>.sqlite`.

After that it makes one backup a day while it runs, and keeps the newest seven. **Back up now** makes one straight away. Each backup is a complete copy of your workspace, attachments, browser bookmarks and history included, taken while you keep working. The one thing left out is your [calendar links](/use/calendars): each link reads a calendar for anyone who has it, so it stays on this computer.

## Restore a backup

1. In **Settings › Data › Backups**, pick a backup in the list and choose **Restore…**, then **Restore**.
2. The window reloads after a moment with the workspace as it was in that backup.

Your calendars keep the links they have now. A calendar that is only in the backup, for example after a restore on a new computer, comes back with its name, colour and last events, and asks for its link: see [Paste a link again](/use/calendars#paste-a-link-again).

Ariadne keeps the data from just before the restore in `.ariadne/before-restore/` in your home folder, so a restore can be undone by hand. Ariadne does not restore while agents are at work, since that would cut them off.

## Copies from before a restore

Each copy in `before-restore` is a whole workspace, so a few restores can take a lot of space. Ariadne keeps the copies from the last three restores and deletes older ones the next time it starts. The copy from the restore you just made is never deleted.

**Settings › Data › Backups** shows how many copies there are and how much space they take. **Show copies** opens the folder.
