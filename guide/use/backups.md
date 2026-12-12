# Backups and restore

Ariadne can copy your whole workspace to a folder every day, such as a folder on a NAS or a synced drive.

## Turn on backups

1. Open **Settings › Data › Backups**.
2. Choose **Choose folder…** and pick a folder. Ariadne makes the first backup at once, named `ariadne-<date>.sqlite`.

After that it makes one backup a day while it runs, and keeps the newest seven. **Back up now** makes one straight away. Each backup is a complete copy of your workspace, attachments, browser bookmarks and history included, taken while you keep working. The one thing left out is your [calendar links](/use/calendars): each link reads a calendar for anyone who has it, so it stays on this computer.

## Shared files

Each backup also holds every project's shared files: the files in the project's shared folder, which you and its agents use. Under **Shared files**, a line says what the last backup holds, for example "The last backup holds the workspace and 2 shared folders: 24 files, 12 MB". It also says when a project's shared folder was not found (a drive that was not connected), or when some files could not be read (open in another app, or not allowed), since those are not in that backup.

![Backups in Settings, with Shared files saying what the last backup holds](/shots/settings-backups-shared-files.png)

Shared files are in the backup file itself, so an encrypted backup encrypts them too. Each day's backup holds a full copy of them, so large shared folders make every backup larger. Shortcuts and links inside a shared folder are not followed, and a backup takes at most 100,000 files.

To leave shared files out, switch off **Back up shared files**. Backups from then on hold the workspace only; those already made keep their files.

## Encrypt backups with a passphrase

A backup is a plain file: anyone who can open the backup folder, on a NAS or in a cloud drive, can read your whole workspace. A passphrase keeps them private.

1. In **Settings › Data › Backups**, under **Encrypt backups**, choose **Encrypt backups…**.
2. Type a passphrase of at least eight characters twice and choose **Encrypt backups**. Ariadne makes today's backup again, encrypted, named `ariadne-<date>.sqlite.enc`.

From then on every backup is encrypted. The backups from before stay as they were until they drop out of the newest seven.

**Keep the passphrase safe.** If you forget it, no encrypted backup can be restored, and nobody can recover it for you. Keep it in a password manager. Encryption is off unless you turn it on, so that backups always restore.

Ariadne keeps the passphrase on this computer, encrypted by your operating system, never in the workspace or a backup. **Change passphrase…** sets a new one for new backups; older backups still need the one they were made with. **Stop encrypting** (press it twice) makes new backups plain files again.

If this computer loses the passphrase, Ariadne still knows that backups are encrypted but cannot make them. It then makes no backups, and the Backups section asks you to **Enter passphrase…**.

## Restore a backup

1. In **Settings › Data › Backups**, pick a backup in the list and choose **Restore…**, then **Restore**. Encrypted backups say "(encrypted)" in the list.
2. The window reloads after a moment with the workspace as it was in that backup.

An encrypted backup opens with the passphrase on this computer. When this computer has none, or the backup was made with an older one, the dialog asks for **Passphrase of this backup**. A wrong passphrase is refused and nothing changes. On a computer that had no passphrase, the one you typed is kept, so the restored workspace goes on making encrypted backups.

Shared files in the backup go back into each project's shared folder. A file that is there now and differs from the backup is moved aside first, into a `files-<date>` folder in `before-restore` (see below), so nothing you changed since is lost; files the backup does not have stay where they are. A shared folder whose place is not on this computer, after a restore on a new one, is made again in `Documents/Ariadne`. After the restart the Backups section says how many shared files came back.

Your calendars keep the links they have now. A calendar that is only in the backup, for example after a restore on a new computer, comes back with its name, colour and last events, and asks for its link: see [Paste a link again](/use/calendars#paste-a-link-again).

Ariadne keeps the data from just before the restore in `.ariadne/before-restore/` in your home folder, so a restore can be undone by hand. Ariadne does not restore while agents are at work, since that would cut them off.

## Copies from before a restore

Each copy in `before-restore` is a whole workspace, so a few restores can take a lot of space. The shared files a restore replaced are kept there too, in a `files-<date>` folder. Ariadne keeps the copies and files from the last three restores and deletes older ones the next time it starts. The copy from the restore you just made is never deleted.

**Settings › Data › Backups** shows how many copies there are and how much space they take. **Show copies** opens the folder.
