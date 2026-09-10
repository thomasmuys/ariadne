# Profile and Preferences

## Ariadne direction — updated 2026-09-10

- Ariadne should fully replace Life Atlas and Obsidian after migration. It owns
  editing, content storage, history, review, and recovery; external Markdown files
  are not required. Git is for application code, not the target content workflow.
- Wants a performant desktop app built with web technologies for knowledge,
  notes, tasks, connected databases, photos, and potentially video. C#/.NET
  experience is not a technology requirement; select the stack for product fit.
- Explicitly wants AI conversations to stay in Codex/Claude, with results stored
  and displayed in Ariadne. External agents should be able to retrieve, create,
  update, and delete application data through supported interfaces.
- Wants all content types to be linkable and interconnected, including notes,
  pictures, videos, and other records, forming one large wiki.
- Shared authoritative records should support many reusable views, optional
  tags across content types, galleries, and dynamic smart collections.
- Durable version history and agent-change inspection/approval/rejection are
  essential. Proper editor undo/redo is a distinct requirement.
- Accepted the revision/change-set direction, with local recovery and occasional
  manual backups initially. More advanced backup solutions can wait.
- Desktop application is the target; may never need a browser client. Future
  cloud storage/hosting remains a separate possibility.
- Interested in configurable AI approval by project or other scope, including
  automatic acceptance and editable diffs. Wants actual use to inform defaults.
- Interested in project-linked embedded web apps, local experiments, and an
  internal browser. Binary resources can live in a managed local folder, with
  future cloud storage/delivery considered later.
- Product direction is agreed; final stack and agent-review defaults remain
  open. The current working vault has not yet been migrated or retired.

See [[Projects/Ariadne|Ariadne exploration and source review]].

## Working style and current vault context

- Developer focused on game development; prefers Codex mode for agentic work.
- Life Atlas stays open alongside conversation throughout the day as a living
  personal wiki for thoughts, ideas, projects, research, and knowledge.
- Prefers substantial AI autonomy for maintaining notes, links, and organization.
- Wants recoverable content and portability to another computer. The existing
  vault uses Git; Ariadne should provide content history and recovery itself.
- Uses the vault locally for now. Cloud hosting may be considered later.
- Prefers a simple workflow. After testing the 300,000-plus-note game vault and
  finding it performed poorly on this computer, chose to revisit the database
  approach for bulk data while keeping personal thinking in Markdown.
- Does not want conversation transcripts saved.
- Daily notes and lightweight tasks/priorities may be useful but are optional.
- Requested concise communication using the caveman skill during setup.

See [[System/Decisions|Decisions]] and [[System/Working Agreements|Working agreements]].
