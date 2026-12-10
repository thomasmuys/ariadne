# Mail

**Mail** reads one inbox, sorts it with AI and drafts replies. Choose **Mail** in the sidebar.

## Connect an account

- **Outlook.com or Microsoft 365**: press **Sign in with Microsoft**, choose your account in the browser and accept the mail permissions.
- **Gmail and other IMAP accounts**: enter the IMAP server (Gmail: `imap.gmail.com`, port 993), your address and an app password, then press **Connect**. To send replies, check the SMTP server Ariadne fills in (Gmail: `smtp.gmail.com`, port 465). For Gmail, make the app password under Google Account › Security › 2-Step Verification › App passwords.

Your password or sign-in is stored encrypted on this computer, so Mail opens without asking next time. **Disconnect**, pressed twice, removes the account.

## Read

Your inbox is listed newest first, unread in bold. Use ↑ and ↓ to move between messages. HTML mail hides pictures from the web until you press **Show images**.

## Archive, delete and mark unread

Each change happens in your real mailbox, so Outlook, Gmail and your phone see it too.

- **Archive** (E) moves the message to your account's archive folder: **Archive** on Outlook and most servers, **All Mail** on Gmail. If the account has none, Ariadne makes an **Archive** folder.
- **Delete** (the Delete key) moves the message to your account's Trash, such as **Deleted Items** on Outlook. Ariadne never erases mail: on an account without a Trash, or a server too old to move messages safely, it leaves the message where it is and says so.
- **Mark unread** (U) shows the message as unread again, here and in your other mail apps.

The buttons sit above the open message. The keys work on the message you are reading, or on the row you moved to with ↑ and ↓. After archiving or deleting, the next message takes its place. A notice under the list offers **Undo** for a few seconds, which puts the message back in the inbox with its triage label and draft. You can also run **Archive message**, **Delete message** and **Mark message unread** from Ctrl+K.

## Triage and reply

- **Triage** sorts unread mail into **Needs reply**, **FYI** and **Newsletter**, each with a one-line summary, and leaves it unread.
- **Draft reply** writes a reply you can edit. **Send**, then **Send now?**, sends it, and the message shows **Replied**.
- **Make task** turns a message into a task with its subject as the title and the sender and text in its description.

Triage and drafts use the AI model of the chosen project, or the default in [Settings › AI](/settings/ai).
