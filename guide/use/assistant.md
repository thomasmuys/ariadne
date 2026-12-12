# Assistant

The assistant answers questions about your whole workspace and changes projects, pages and tasks for you. Every change it makes is listed under its reply with **Undo**.

## Open it

- Press **Ctrl+J** on a page to open the assistant beside it. It says **Include the page "…"**, so you can ask about that page or what you selected.
- Choose **Assistant** in the sidebar, or **Full screen** in the panel, for the full view with your conversations. Ctrl+J takes you back.
- To rewrite a passage right where it is, select it and press **Ctrl+Shift+J** instead: see [Rewrite with Ask AI](/use/pages#rewrite-with-ask-ai).

The full view lists your **Conversations**. Rename, delete or star one from its header; starred ones show in the sidebar's Favourites, and `[[` links to them from pages. Beside its title, a conversation shows how many tokens its answers took (every answer counts, an answer you asked again too) and what they would have cost at API prices; point at it to see them by type. A model with no known price shows **Unpriced**, and a local model **Local**.

## Set up a project

Try “Create a green project called Garden with a Planting plan page and a Buy seeds task.” The assistant can also rename a project, edit its description, change its icon or tile colour, and move it up or down the project list. Only you can [link a folder](/start/projects#link-folders).

Under **Changed**, click the project name to open its home. Each change has its own **Undo**. To undo the whole setup, undo the tasks, pages and edits first. Undo can remove the project while it’s empty and unchanged.

## Conversations in a project

A conversation you start while a [project](/start/projects) is chosen belongs to that project, and stays in it when you switch. Its replies are told which project they are in, so "this project" means it, and they sign in as the project's [identity](/settings/ai#identities). A conversation in no project follows whichever project is chosen when you ask.

While a project is chosen, the list shows that project's conversations first, under its name, and every other conversation under **Other conversations**, with the name of the project each one is in. With **All projects** chosen, every conversation shows with its project's name.

To move a conversation, open it and press **Move to project** in its header, or choose **Move this conversation to another project** in Ctrl+K. Pick a project, or **No project**. A notice says where it went, with **Undo**. What was said so far stays as it was; later replies follow the new project. Deleting a project leaves its conversations in no project. Agents can do the same with the `move_conversation` tool, and `find_conversations` can keep to one project.

![The Assistant view with a project chosen: its conversations first, then Other conversations, each with its project](/shots/assistant-projects.png)

A reply in a project with [Instructions](/start/projects#instructions) or a [Memory page](/start/projects#memory), or while your [Memory](#memory) page has something on it, says under it what it followed: **Used: Instructions, Memory, Project memory**, followed by the repository files it was sent when the project [follows a repository's instructions](/start/projects#repository-instructions), such as `CLAUDE.md, AGENTS.md`. Point at a name to see the version it got and how long it was; click it to open that page's **History** at that version, so you can check whether a rule was there when it answered.

## Find a past conversation

Type in **Search conversations** above the list (or press **Ctrl+F** in the full view) to find conversations by words in their title, your questions and the answers. Each one found shows the line where your words matched, and opens with that message in the middle of the screen, glowing for a moment. Each word you type finds words that start with it, so `bow` finds **bowline**. Press **↓** to move from the box into the list, **Enter** in the box to open the first one found, and **Esc** to clear the search and see every conversation again. The same box is in the panel beside a page, under **Conversations**.

You can also find conversations from anywhere with **Ctrl+K** (type `chat:` to see only them): they open at the message that matched too. Ctrl+K's **Search conversations** opens the full view with the box ready. Agents, and the assistant itself, can look up past conversations the same way, with the `find_conversations` tool. Each conversation found names its project.

![The Assistant view with a search for “loop”, each conversation found with the line that matched](/shots/assistant-search.png)

## Save an answer to a page

To keep an answer, press **Save to page** under it. Type to find a page by its title, or type a new name to make a page, then press **Enter** or click it. The page open behind the assistant, and the page you saved to last, come first. The answer goes at the end of the page, under a line **From** with a link back to the conversation. A notice says where it went, with **Undo**, which takes the answer out again (or moves a page it made to the trash). **Esc** closes the list without saving. From the keyboard, **Save the last answer to a page** in Ctrl+K opens the same list under the last answer.

## Ask and change

Ask “What is waiting on me?” for a summary of [Needs you](/use/needs-you) across your projects. Add “in this project” to narrow it down. Only you can answer a prompt or approve work.

Ask things like "What did I decide about the inventory system?" or "Add three tasks for the inventory epic". The assistant searches and reads your pages, shows the pages it read as links, and can create and edit pages, tasks and comments. Ask for a page inside another ("Add a page Packing list under Trip") and it puts it there; if two pages share that name, it asks which one you mean. Ask it to write something new, such as a story or a letter on a new page, and it starts writing straight away (it still reads your pages when the writing draws on them), then links to the page instead of repeating it. In a [database](/use/databases) it can add rows, change many rows' properties at once, and add, change or delete properties. In a project with a [shared folder](/start/projects#shared-files) it can list and read the files there (PDFs too), write a new text file such as a report or notes, make folders and rename files; it never writes over a file, and **Undo** takes back a file it wrote (unless you changed it since), a folder it made (while it is empty) or a name it gave. Click a file under **Changed** to open it. It can also read your [mail](/use/mail#the-assistant-and-agents), archive or delete conversations, mark them read or unread and write replies and new mail as drafts, which only you send. Under the reply, **Changed** lists each change; **Undo** puts back exactly what was there. If someone wrote in a comment thread since, Undo says so instead of removing their words.

Ask “What meetings do I have next week?” or “Who organised the review, and what's the call link?” The assistant can read events on the [calendars you show](/use/calendars) and check how long before meetings Ariadne notifies you.

![A project conversation with the shared file Brief.txt attached; the reply wrote Summary.md in the shared folder and lists it under Changed with Undo](/shots/assistant-shared-files.png)

### Organise and recover pages

- Ask “Move Packing list just before Tickets and give it a suitcase icon.” You can also move a page inside another page or to the top level of a project.
- Ask “Start Trip planning from my Meeting notes template” or “Open today’s daily note.” The assistant links to the existing note if you already have one.
- Ask “Find Trip planning in the trash and restore it.” Its subpages come back too.
- To check an older draft, ask “Show me yesterday’s version of Trip planning.” If you ask to restore it, Ariadne saves your current text in [History](/use/pages#history) first.

Use **Undo** under the reply to take back a change. For a database row, you can undo the restored text and properties separately.

## Edit, retry or ask another model

When an answer misses, you don't have to start over.

- **Edit** under your last question puts it back in the question box, with what it carried. Change it and send: it replaces that question and its answer. You can also press **↑** in an empty question box, or choose **Edit your last question** in Ctrl+K. **Esc** or **Cancel** stops editing and puts back what you were typing.
- While you edit, the box lists what the answer changed in your workspace, such as a page it added to. Those changes stay when the answer goes, so press **Undo** on any you don't want before you send.
- **Retry** under the last answer asks the same question again with the same model. The **▾** beside it (**Ask another model**) lists every model, to ask the question of another one instead, such as Codex after Claude. What the earlier answer changed stays, and a note under Retry says so: undo those changes first if the new answer should make them again.
- The earlier answers stay. **‹** and **›** under the answer flip between them, with **1 of 2** and the model that gave each one. The answer you leave showing is the one the assistant reads when you ask a follow-up.

![An answer asked of three models, showing 3 of 3 with Retry and Ask another model](/shots/assistant-retry.png)

Only your last question can be edited, and only its answers asked again, so nothing later in the conversation was built on what they replace.

## Attach files, pictures and pages

Show the assistant what you mean instead of describing it:

- **Attach** under the question box (**Ctrl+U**) picks files from your computer. You can also drop files on the question box, or paste a screenshot into it.
- Type **@** and a few words to attach a page, task or conversation. **↑** and **↓** move through the matches, **Enter** or **Tab** attaches one and **Esc** closes the list.
- In a conversation that belongs to a project, **@** also lists the files in the project's [shared folder](/start/projects#shared-files) whose names hold the words you typed, marked **File** with their place in the folder (such as _designs/brief.pdf_). Attaching one sends it as it is now, like a file you picked from your computer: the chip says **Adding…** for a moment, or why it can't go along.

![A question with a picture, a PDF, a text file and a page attached](/shots/assistant-attachments.png)

Each attachment shows as a chip above the question box until you send. Its **×** removes it, and so does **Backspace** in an empty box; **Undo** next to "Removed …" puts it back. **Send** waits while a file is still uploading.

- **Pictures** (PNG, JPEG, GIF, WebP) go to models that can see them: Claude, Codex and Gemini CLI. With another model, the chip says **Left out: this model can't see pictures**, and the rest of the question still goes. Large pictures are scaled down first.
- **PDFs** (up to 25 MB) and **text files** such as Markdown, CSV, JSON or code (up to 1 MB) are read as text. A very long one is cut, and the assistant is told so. A scanned PDF with no text, or one locked with a password, says **Left out: it could not be read** under your question.
- **Pages, tasks and conversations** go as they read when you send, and their chips link to them.

A question can carry up to 10 attachments, with pictures adding up to 15 MB. They stay with it in the conversation: click a file to open it with its app. Later questions in the same conversation send the earlier files and pictures again, so you can ask follow-ups about them. Attached files are kept with your workspace and go into [backups](/use/backups).

## Models

By default the assistant uses your Claude subscription through Claude Code (see [First start](/start/first-start#_3-connect-an-ai-tool)). The **Model** menu under the question box picks who answers. It lists models under the connection they run through, and shows the one you picked with it, such as **Claude Opus 5.5 · Claude Code**; you can [rename connections](/settings/ai#assistant-and-subscriptions). Inside a project, the menu lists the connections of the project's [identity](/settings/ai#identities), such as **Work Claude**, and replies sign in with them; outside a project it uses the default identity.

- **Claude Code**: its **Default model** or one of the models your Claude Code lists for your plan, such as **Claude Fable 5.2** or **Claude Opus 5.5**, on your Claude subscription. When Claude Code can't be asked (it isn't installed yet, or your computer is offline), the menu offers the current models: Opus 5.5, Fable 5.2, Sonnet 5.5 and Haiku 5.5.
- **Codex**: its **Default model** or one of the models Codex lists, on your ChatGPT plan. Install [Codex](https://developers.openai.com/codex/cli) and run `codex login` once in a terminal, choosing **Sign in with ChatGPT**. The assistant gets only Ariadne's own tools through Codex: it can't run commands, change files on your computer or search the web, and it doesn't use other tools you added to Codex. Codex can still look at pictures on your computer when it's asked to.
- **Gemini CLI**: its **Default model** or one of the models Gemini CLI lists for your account (such as **Auto (Gemini 3)**), on your Google account. Older versions of Gemini CLI list none and use their own default. Install [Gemini CLI](https://geminicli.com) and run `gemini` once in a terminal, choosing **Sign in with Google**. The assistant gets only Ariadne's own tools through Gemini CLI: its own file, command and web search tools and the other tools you added to it are switched off, and if it still starts one of them, Ariadne stops the answer.
- **Copilot CLI**: its **Default model** or one of the models Copilot CLI lists for your plan (such as **Auto**, where Copilot picks, or **GPT-5.4 · Copilot CLI**), on your GitHub Copilot subscription. These are listed apart from the same models through Claude Code or Codex, since each counts against a different subscription. If Copilot CLI no longer offers the model a conversation uses, the reply says so; pick another model and ask again. Install [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) and run `copilot login` once in a terminal. The assistant gets only Ariadne's own tools through Copilot CLI: its own file, command and GitHub tools and your instruction files are left out. Ariadne turns off Copilot's own allow-all setting for each reply, and every change it makes shows under **Changed** with **Undo**.
- **Local model server**: a model from a server on your computer, set up in [Settings › AI](/settings/ai).

Each tool's list is read once and kept. It is read again a minute later if the tool couldn't say, and after **Settings › AI** sees you signed in or out, so a new plan's models show up the next time you open the assistant or a new run, without restarting Ariadne.

When the assistant opens, Ariadne checks each connection the same way **Settings › AI** does. A connection that isn't installed, isn't running or needs attention says so in its heading in the **Model** menu, such as **Codex · Not installed**, and pointing at one of its models shows what is wrong. You can still pick it. While the model you picked can't answer, a line under the question box says why, and **Fix in Settings** opens that connection in Settings, where its fix is.

### When Claude Code isn't signed in

If an answer stops because of how Claude Code signs in, the answer says so in one line with the button that fixes it:

- **Claude Code is not signed in.** **Sign in** opens **Settings › AI › Assistant and subscriptions** on Claude Code's **Sign in** button. Press it, and finish signing in in your browser.
- **This account can't use Claude Code.** **Change account** opens the same place, to sign out and sign in with another account. **Retry** stays, to ask again once you have.
- **Claude Code is set up with an API key.** Ariadne only uses your Claude subscription. **Fix in Settings** opens Claude Code's row, which says where the key comes from.
- **Your Claude plan does not cover this.** **Check your plan** opens your plan on claude.ai. **Retry** stays, to ask again once your plan covers it.

Until you've signed in, **Retry** is hidden, since asking again can't work yet. Ariadne checks Claude Code again when such an answer comes and when you come back to the window, so signing in from a terminal works too. Once it sees Claude Code signed in, the line says it is ready and **Retry** comes back. If Claude Code already said it was signed in when the answer failed (a sign-in that ran out, for example), the line keeps **Sign in** beside **Retry**. The tool's own message about the problem goes to the log in [Settings › Diagnostics](/settings/ariadne#diagnostics).

![An answer that stopped because Claude Code isn't signed in, with Sign in](/shots/assistant-sign-in.png)

Whichever you pick, the assistant reads and changes your pages and tasks the same way, and every change shows under **Changed** with **Undo**. A project can choose which model the assistant starts with; see [Projects](/start/projects#choose-a-project-s-ai-model). Each conversation remembers its model.

## Memory

Tell the assistant something to remember, such as "My games use Godot". Under the reply, **Save to memory** adds the fact to your **Memory** page, which every new conversation reads. Open it with **Memory** in the header and edit it like any page.

In a project's chat, the suggestion also asks where to keep it: **This project** saves it on the project's own [Memory page](/start/projects#memory), which only that project's chats and runs read, and **Everywhere** on yours. The likely one is picked; press the other to change it. Under a saved fact, **Open Memory** opens the page it went to. A project can also leave your own Memory page out of its chats and runs with **Use my Memory in this project**.

To keep part of an answer for the project, select it and press **Remember in project**; see [Memory](/start/projects#memory).

## Artifacts

Ask for a small tool, such as "Make me a damage calculator and put it in my design doc". The assistant makes an **artifact**: a little app that runs sandboxed in the chat and in pages. It starts **Offline**; **Allow web** lets it reach the internet and **Block web** turns that off. **Artifacts** in the header lists them, to rename or delete; `/artifact` puts one in another page.
