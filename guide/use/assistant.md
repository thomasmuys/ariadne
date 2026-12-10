# Assistant

The assistant answers questions about your whole workspace and changes pages and tasks for you. Every change it makes is listed under its reply with **Undo**.

## Open it

- Press **Ctrl+J** on a page to open the assistant beside it. It says **Include the page "…"**, so you can ask about that page or what you selected.
- Choose **Assistant** in the sidebar, or **Full screen** in the panel, for the full view with your conversations. Ctrl+J takes you back.

The full view lists your **Conversations**. Rename, delete or star one from its header; starred ones show in the sidebar's Favourites, and `[[` links to them from pages.

## Ask and change

Ask things like "What did I decide about the inventory system?" or "Add three tasks for the inventory epic". The assistant searches and reads your pages, shows the pages it read as links, and can create and edit pages, tasks and comments. Under the reply, **Changed** lists each change; **Undo** puts back exactly what was there. If someone wrote in a comment thread since, Undo says so instead of removing their words.

## Models

By default the assistant uses your Claude subscription through Claude Code (see [First start](/start/first-start#_3-sign-in-to-claude-code)). The **Model** menu under the question box picks a Claude model, or one from a model server on your computer, set up in [Settings › AI](/settings/ai). It lists models under the connection they run through, and shows the one you picked with it, such as **Claude Opus 5.5 · Claude Code**; you can [rename connections](/settings/ai#assistant-and-subscriptions). A project can choose which model the assistant starts with; see [Projects](/start/projects#choose-a-project-s-ai-model). Each conversation remembers its model.

## Memory

Tell the assistant something to remember, such as "My games use Godot". Under the reply, **Save to memory** adds the fact to your **Memory** page, which every new conversation reads. Open it with **Memory** in the header and edit it like any page.

## Artifacts

Ask for a small tool, such as "Make me a damage calculator and put it in my design doc". The assistant makes an **artifact**: a little app that runs sandboxed in the chat and in pages. It starts **Offline**; **Allow web** lets it reach the internet and **Block web** turns that off. **Artifacts** in the header lists them, to rename or delete; `/artifact` puts one in another page.
