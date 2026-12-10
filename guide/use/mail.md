# Mail

**Mail** reads one inbox, sorts it with AI, drafts replies and sends new mail. Choose **Mail** in the sidebar.

## Connect an account

- **Outlook.com or Microsoft 365**: press **Sign in with Microsoft**, choose your account in the browser and accept the mail permissions.
- **Gmail and other IMAP accounts**: enter the IMAP server (Gmail: `imap.gmail.com`, port 993), your address and an app password, then press **Connect**. To send mail, check the SMTP server Ariadne fills in (Gmail: `smtp.gmail.com`, port 465). For Gmail, make the app password under Google Account › Security › 2-Step Verification › App passwords.

Your password or sign-in is stored encrypted on this computer, so Mail opens without asking next time. **Disconnect**, pressed twice, removes the account.

## Read

Your inbox is listed newest first, unread in bold. **Mail** in the sidebar shows how many messages are unread, and the number drops as you open them. Mail you read or mark unread in another app, such as Outlook or your phone, follows at the next check, within five minutes, or when you press **Check now**. Opening a message here marks it read in Ariadne only, so it stays unread in your other apps. Use ↑ and ↓ to move between messages. HTML mail hides pictures from the web until you press **Show images**.

To find a message, press **Ctrl+K** and type a sender's name, an address or words from the subject: messages show marked **Mail**, and Enter opens one here. Search also reads the AI summary from triage and the text of messages you opened recently.

## Attachments

Files sent with a message are listed above its text, each with its size:

- **Open** opens the file with its app on your computer, such as your PDF reader. Programs and scripts aren't run: Ariadne shows them in their folder instead.
- **Save…** asks where to save a copy.
- **Add to page…** puts the file at the end of a page, as a file you can read or open there. Type to find the page, use ↑ and ↓ to choose another, and press Enter. Type a name no page has to make a new page. **Open page** then takes you there.

Every file in the message is listed with its size, however large the message is. Ariadne fetches a file from the mail server only when you press one of these, and only that file, so a big file never holds up a small one next to it. It handles files up to 25 MB, the same as a page: a larger file is marked **too large**. Pictures shown inside the message aren't listed.

![A message with a PDF and a text file attached, each with Open, Save… and Add to page…](/shots/mail-attachments.png)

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

## Write a new mail

Press **New mail** above the inbox, or run **New mail** from Ctrl+K. A form takes the place of the open message:

- **To**: type two letters of a name or address and Ariadne suggests people you have mail from. Use ↓ and Enter, or click, to pick one. Separate several addresses with commas.
- **Subject** and **Message**: plain text.

**Send**, then **Send now?**, sends it to the addresses in **To** and nobody else; the header then says who it went to. **Discard**, pressed twice, clears the form. If you open a message before sending, what you typed stays: press **New mail** to get back to it. It is kept until you close Ariadne.

Triage and drafts use the AI model of the chosen project, or the default in [Settings › AI](/settings/ai).
