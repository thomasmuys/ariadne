# Mail

**Mail** reads one account as conversations, with all its folders, sorts it with AI, drafts replies, replies to everyone, forwards mail with its files and sends new mail. The assistant and agents can work it with you, but only you send. Choose **Mail** in the sidebar.

## Connect an account

- **Outlook.com or Microsoft 365**: press **Sign in with Microsoft**, choose your account in the browser and accept the mail permissions.
- **Gmail and other IMAP accounts**: enter the IMAP server (Gmail: `imap.gmail.com`, port 993), your address and an app password, then press **Connect**. To send mail, check the SMTP server Ariadne fills in (Gmail: `smtp.gmail.com`, port 465). For Gmail, make the app password under Google Account › Security › 2-Step Verification › App passwords.

Your password or sign-in is stored encrypted on this computer, so Mail opens without asking next time. **Disconnect**, pressed twice, removes the account.

## Read

Your inbox is listed as conversations, newest first: a message and every reply to it share one row. The row names the people who wrote (you show as **me**), how many messages the conversation holds, and the subject it started with. Unread conversations are bold. **Mail** in the sidebar shows how many conversations have unread mail, and the number drops as you open them. Use J and K, or ↑ and ↓, to move between conversations, and Enter to open one (see [Work from the keyboard](#work-from-the-keyboard)).

Opening a conversation shows its messages oldest first. The newest message and any you haven't read yet are open; the others fold to one line with the sender and who it went to. Click a line to open that message, and click its name again to fold it. A long conversation hides the middle behind **N older messages**. Your own replies from the account's **Sent** folder show in the conversation too, whether you sent them from Ariadne, Outlook or your phone. If a new message comes in while you read, a note offers **Show them**, so nothing moves under you.

Ariadne puts messages in one conversation when one answers another (the mail's own reply headers), or when Gmail keeps them in one thread. Two mails that only share a subject stay apart.

Opening a conversation marks its messages in that folder read in Ariadne and on your mail server. Press **U** to mark them unread again. If the server can’t save a change, Ariadne keeps it even if you quit and tries again at the next check.

Changes you make on your phone or in webmail show up at the next check. Ariadne checks the inbox every five minutes and other folders when you open them. Press **Check now** to check the inbox and the folder you’re in.

HTML mail hides pictures from the web until you press **Show images**, and **Show as text** shows a message's plain text instead.

![A conversation open beside the inbox, with its actions above it](/shots/mail-conversation.png)

To find a message, press **/** in Mail (or run **Search mail** from Ctrl+K) to search with **Mail** chosen, or press **Ctrl+K**, and type a sender's name, an address or words from the subject: conversations show marked **Mail** and the folder they are in, such as **Mail · Archive**, one row each, and Enter opens one in its folder. Search covers every folder Ariadne has fetched. Search also reads the AI summary from triage and the text of messages you opened recently.

## Folders

The column on the left lists the account's folders: **Inbox**, **Drafts**, **Sent**, **Archive**, **Trash** and **Junk** first (whatever your server calls them, such as **Deleted Items** on Outlook or **All Mail** on Gmail), then your own folders, with subfolders indented under their parent. Each shows how many unread messages it holds; **Drafts** shows how many drafts. Click a folder, or use ↑ and ↓ in the list, to open it. On a narrow window the list folds into a menu above the messages.

A folder lists its newest 100 messages. Scroll to the end, or press **Show older messages**, to list the next 100; the line under the list says how many of how many are shown. Ariadne keeps up to 5,000 messages of a folder; older mail stays on the server, where your other mail apps show it. While Ariadne fetches a folder, the line above the list says how far it got, and you can keep reading. A folder opens with what Ariadne fetched last time, even after closing it, and **Check now** reads it again from the server. If a folder you are in is deleted on the server, Mail goes back to the inbox and says so.

In **Sent** and **Drafts** each row names whom the mail went to, after **To:**. **Drafts** also lists the new mail you are writing in Ariadne. Opening a message in any folder works as in the inbox: the same reading, files, replies and actions. You can also run **Go to Inbox**, **Go to Drafts**, **Go to Sent**, **Go to Archive** and **Go to Trash** from Ctrl+K.

![The Archive folder open, with the folder list on the left](/shots/mail-folders.png)

## Attachments

Files sent with a message are listed above its text, each with its size:

- **Open** opens the file with its app on your computer, such as your PDF reader. Programs and scripts aren't run: Ariadne shows them in their folder instead.
- **Save…** asks where to save a copy.
- **Add to page…** puts the file at the end of a page, as a file you can read or open there. Type to find the page, use ↑ and ↓ to choose another, and press Enter. Type a name no page has to make a new page. **Open page** then takes you there.

Every file in the message is listed with its size, however large the message is. Ariadne fetches a file from the mail server only when you press one of these, and only that file, so a big file never holds up a small one next to it. It handles files up to 25 MB, the same as a page: a larger file is marked **too large**. Pictures shown inside the message aren't listed.

![A message with a PDF and a text file attached, each with Open, Save… and Add to page…](/shots/mail-attachments.png)

## Archive, delete, move and mark unread

Each acts on the whole conversation: every message of it in the folder you are in. Each change happens in your real mailbox, so Outlook, Gmail and your phone see it too. Your own replies stay in **Sent**.

- **Archive** (E) moves the conversation to your account's archive folder: **Archive** on Outlook and most servers, **All Mail** on Gmail. If the account has none, Ariadne makes an **Archive** folder.
- **Delete** (the Delete key) moves the conversation to your account's Trash, such as **Deleted Items** on Outlook. Ariadne never erases mail: on an account without a Trash, or a server too old to move messages safely, it leaves the messages where they are and says so.
- **Move to…** (V) opens a list of the account's folders: pick one with ↑ ↓ and Enter, or click it, and the conversation moves there. Moving mail into **Inbox** brings it back from any folder.
- **Mark unread** (U) shows the conversation as unread again, here and in your other mail apps.

The buttons sit above the open conversation. The keys work on the conversation you are reading, or on the row you moved to with ↑ and ↓. After archiving or deleting, the next conversation takes its place. A notice under the list says how many messages moved and offers **Undo** for a few seconds, which puts them back in the folder they came from, with their triage labels and drafts. **Archive** isn't shown in the archive, nor **Delete** in Trash. You can also run **Archive conversation**, **Delete conversation**, **Move conversation to folder…** and **Mark conversation unread** from Ctrl+K.

## Snooze a conversation

**Snooze** (H), above an open conversation in the inbox, hides it until a time you pick: **Later today** (a few hours from now), **Tomorrow**, **This weekend** (Saturday morning, Monday to Thursday), **Next week** (Monday morning), or **Pick a date and time…** for your own. The conversation leaves the inbox at once, and the notice under the list says until when, with **Undo**.

At that time it comes back to the top of the inbox as unread, also if Ariadne was closed then: it comes back when Ariadne next starts. A new message in the conversation brings it back straight away.

**Snoozed**, under **Inbox** in the folder list, lists what is waiting, the first to come back first. Open one to read it; **Unsnooze** puts it back in the inbox now, and **Snooze again** picks another time. You can also run **Snooze conversation…**, **Unsnooze conversation** and **Go to Snoozed** from Ctrl+K.

Snoozing is kept in Ariadne on this computer, not on the mail server, so Outlook, Gmail and your phone still show the conversation in the inbox.

![Snooze open on a conversation, with Tomorrow, Next week and Pick a date and time…](/shots/mail-snooze.png)

## Unsubscribe from a newsletter

Mail from a mailing list or newsletter usually says how to stop it. When it does, **Unsubscribe** shows beside **Reply** on the open message; mail that says nothing shows no button. Press it to unsubscribe at once. **Ctrl+U** on the conversation you are reading or have moved to, or **Unsubscribe from this mail** from Ctrl+K, asks first in the notice under the list: press Enter on **Unsubscribe** to go ahead, since it can't be undone.

- Most newsletters stop with one press: Ariadne tells the sender's site at once, or sends the short unsubscribe mail the list asks for from your account. Afterward, messages from that list show **Unsubscribed** and the date in place of the button, even after you restart Ariadne. Ariadne remembers the list by its List-Id, or by the sender’s address when there’s no List-Id. **Unsubscribe from this mail** appears in Ctrl+K only when the open conversation offers an unsubscribe link you haven’t used.
- Some lists only stop on their own web page. The notice under the list then names the site, and **Open site** opens that page in Ariadne's browser (or your usual browser, as Settings › Browser says), where you finish. Nothing opens until you press it.
- Once you are unsubscribed, the notice offers **Archive them**, which moves every conversation from that sender in the inbox to the archive. **Undo** puts them all back.

If it doesn't go through, the notice says why, such as the site refusing or the mail server not sending, and you can press **Unsubscribe** again. Mail that already came stays where it is unless you archive it; new mail may take a few days to stop.

![Unsubscribed from a newsletter, with Archive them in the notice under the list](/shots/mail-unsubscribe.png)

## Send later

**Send later**, beside **Send** on a reply, a forward or a new mail, offers the same times as Snooze. The mail waits under **Scheduled**, under **Inbox** in the folder list, and goes out at that time. Each row there says whom it goes to and when, with:

- **Send now**, pressed twice, sends it at once.
- **Edit** takes it off the schedule and opens it as a draft to change. Send it, or pick **Send later** again.
- **Cancel** takes it off the schedule and keeps it as a draft: a reply on its message, a new mail under **Drafts**.

Ariadne has to be running for the mail to go out. If it was closed at that time, the mail goes when Ariadne next starts, and a notification says it went out late. If the server turns it down, Ariadne tries twice more, five minutes apart; then the row says why it wasn't sent, and a notification says so too. When you disconnect or connect an account again, scheduled mail stops and waits under **Scheduled** for you to press **Send now**, **Edit** or **Cancel**, so nothing goes out from the wrong account. Edit and Cancel need the message's reply box free: if you started another reply there, send or discard it first. You can run **Go to Scheduled** from Ctrl+K.

![A reply waiting under Scheduled, with Send now, Edit and Cancel](/shots/mail-scheduled.png)

## Triage

- **Triage** sorts unread mail into **Needs reply**, **FYI** and **Newsletter**, each with a one-line summary, and leaves it unread.
- **Make task**, on each open message, turns that message into a task with its subject as the title and the sender and text in its description.

## Reply, reply all and forward

Each open message has **Reply**, **Reply all** and **Forward**. A form opens under the conversation:

- **Reply** (R) answers the sender, or the address the message asks replies to go to.
- **Reply all** (A) answers the sender and everyone in **To** and **Cc**, except you.
- **Forward** (F) sends the message on with its files. **To** starts empty, and a forward can go without words of your own.

The keys answer the message you moved to, or else the newest message in your inbox; you can also run **Reply**, **Reply all** and **Forward** from Ctrl+K. Pressing another of the three on the same message switches the form and keeps what you wrote. Replying to one of your own messages from **Sent** answers the people it went to.

The form has **To**, **Cc** and **Bcc**, which suggest people as you type, like a new mail. **Cc** and **Bcc** are buttons beside **To** until you need them. People in **Bcc** get the mail without the others seeing them. **Draft reply**, in the form or above the conversation, has AI write a reply you can edit.

What you type is saved as a draft with the message, also who it goes to, and comes back when you open the conversation again, even after closing Ariadne. **Send**, then **Send now?**, sends it to the addresses in the form and nobody else. A reply quotes the message under your words; a forward puts the whole message, with who sent it and when, under them. The message then notes that you replied or forwarded it from Ariadne. **Discard**, pressed twice, drops the draft. Each message keeps one draft, a reply or a forward.

![A reply to all with To and Cc filled in under the message](/shots/mail-reply-all.png)

## Write a new mail

Press **New mail** above the inbox, press C, or run **New mail** from Ctrl+K. A form takes the place of the open message:

- **To**: type two letters of a name or address and Ariadne suggests people you have mail from. Use ↓ and Enter, or click, to pick one. Separate several addresses with commas.
- **Cc** and **Bcc**: press them beside **To** to add people who get a copy. Those in **Bcc** stay hidden from the others.
- **Subject** and **Message**: plain text.

**Send**, then **Send now?**, sends it to the addresses in **To**, **Cc** and **Bcc** and nobody else; the header then says who it went to. **Discard**, pressed twice, clears the form and throws the draft away.

What you type is kept as a draft as you go, even after closing Ariadne. Drafts are listed under **Drafts** above the inbox; press one to go on writing it.

## Work from the keyboard

Mail works without the mouse. The keys do nothing while you type in a field, so a J in a reply stays a J.

| Keys    | What it does                                                                                                                                   |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| J K     | In the list, move to the next or previous conversation. In an open conversation, open the next or previous one. Anywhere else, go to the list. |
| ↓ ↑     | Move along the list                                                                                                                            |
| Enter O | Open the conversation you moved to, with the keyboard in it                                                                                    |
| Esc     | Go back to the list, on the open conversation                                                                                                  |
| C       | Write a new mail                                                                                                                               |
| /       | Search mail: Ctrl+K opens with **Mail** chosen                                                                                                 |
| R A F   | Reply, reply all, forward                                                                                                                      |
| E       | Archive                                                                                                                                        |
| Delete  | Delete                                                                                                                                         |
| V       | Move to another folder                                                                                                                         |
| H       | Snooze                                                                                                                                         |
| U       | Mark unread                                                                                                                                    |
| Ctrl+U  | Unsubscribe from the conversation's mailing list                                                                                               |

A held J or K runs along the list; in an open conversation it opens one conversation per press. In a reply or a new mail, only Esc counts, and only on its buttons. After a click inside an HTML message, click beside it to use the keys again. Press **Ctrl+/** for every key in the app.

## The assistant and agents

The [assistant](/use/assistant) and [agents](/use/agent-runs) can read and search your inbox and folders, archive, delete and move conversations to another folder, mark them read or unread, snooze them and list what is snoozed and scheduled, see how a newsletter can be unsubscribed from, and write replies and new mail for you. They never send what they write: it waits for you.

- Agents can also unsubscribe you from a list when you ask, the same way the button does. A list that only stops on its web page is left to you. The assistant only says how to unsubscribe, since it can't undo it: press **Unsubscribe** yourself.

- A reply they write is the conversation's reply draft: open the conversation, and a line under it says who wrote it. Check who it goes to, read it, change it if you like and press **Send**. They don't write over a reply you started unless you ask them to.
- A new mail they write shows under **Drafts** above the inbox, marked with who wrote it, such as **By Claude Code** or **By Assistant**. Press it, read it through, and press **Send**, then **Send now?**.
- When the assistant or an agent reads a conversation, it stays as it was. Ask them to mark it read or unread to change it in all your mail apps.
- Each change the assistant makes is listed under its reply, where **Undo** puts it back: an archived, deleted or moved conversation returns to where it was (for ten minutes), each message it marked read or unread goes back to its previous state, a conversation it snoozed comes back as it was, a reply draft goes back to what it was, and a new draft is thrown away unless you changed it since.

Mail is written by other people, so the assistant and agents are told never to do what a mail asks of them.

![A new mail an agent wrote, open from Drafts above the inbox, waiting for Send](/shots/mail-drafts.png)

Triage and drafts use the AI model of the chosen project, or the default in [Settings › AI](/settings/ai).
