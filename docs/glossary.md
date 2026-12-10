# Ariadne language

Ariadne keeps personal content and its relationships independently of the places
where that content is shown.

## Language

**Content item**: One independently identified note, project, game, task, media
item, source, or collection. The same item can appear in multiple contexts.
_Avoid_: Copy, project-owned content

**Item identity**: The permanent identity of a content item, independent of its
title, location, memberships, external provider, and resource representations.
_Avoid_: Title key, path key

**Source record**: A content item identifying a referenced web source by a title
and URL. A source record does not imply that the page has been captured locally.
_Avoid_: Capture, downloaded original

**Resource**: A catalog record with a stable resource ID and descriptive
metadata. Its identity is independent of original name or context and is
distinct from both a content item ID and the original's object key.
_Avoid_: Item ID, filename key

**Resource object**: An immutable managed original identified by a digest-derived
object key. Several resource records can refer to the same bytes; current or
retained resource history keeps the original needed for recovery.
_Avoid_: Item, attachment copy, editable file

**Provider identity**: An external provider's key for its own record. It is
provenance or lookup information, not an Ariadne item's identity.
_Avoid_: Item ID

**Trash**: Where a deleted page goes, with the pages inside it, for 30 days.
A page in the trash keeps its content, history and comments, counts as
missing everywhere else, and can be restored or deleted for good.
_Avoid_: Archive, recycle bin

**Code link**: A commit whose message, or a pull request whose title, mentions a
task's key (`T-42`). Read from the Git history of the linked folders of the
task's project, and from GitHub; never stored.
_Avoid_: Commit reference, smart commit

**Conversation**: A saved chat with the AI about the whole workspace, in the
Chat view. Its replies link the pages and tasks they read and list what they
created.
_Avoid_: Chat (for the saved item), thread, session

**Browser tab**: A web page open inside Ariadne, in the Browser view. Tabs
belong to a window, browse in their own session apart from the app, and close
with the window.
_Avoid_: Web view, webview, embed

**Time entry**: A stretch of time spent on a task, from a start to an end. A
task's tracked time is the sum of its entries.
_Avoid_: Log, session

**Timer**: A time entry that is still running: it has a start and no end. Only
one runs at a time; starting another stops it.
_Avoid_: Stopwatch, clock
