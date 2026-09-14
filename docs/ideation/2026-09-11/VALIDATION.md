# Validation — 2026-09-11

- All 233 JSON entries have unique consecutive IDs; the Markdown contains the same 233 entries.
- Downloadable Markdown and the main proposal are byte-identical.
- All local HTML, script, stylesheet, and data references are present; all JavaScript files pass Node syntax checks.
- The original handover's 29 manifest hashes remain unchanged.
- The loopback server returned HTTP 200; the gallery was opened in the Codex in-app browser.
- Visually inspected all five studies and the catalogue at the normal browser size.
- Checked all five studies at 390 px and the catalogue at 720 px. Fixed the knowledge-results panel overflowing its grid. Browser viewport override was reset afterward.
- All six distinct external reference images loaded successfully; image credits are included.
- Accepted the sample Frostpunk reference and followed it into the game page.
- Opened the connection map and photo filter; checked the visible layouts and equivalent connection list.
- Accepted a sample change set (revision 13), then restored older wording into revision 14 while revisions 13, 12, and 11 remained visible.
- Moved a sample task to Done on the board and verified the project checklist reflected it.
- Checked exact numeric lookup (#49), title search, local choice persistence across reload, and readable JSON export. The in-app download-event probe did not acknowledge the automatic download, so export also exposes selectable JSON and Copy JSON; a Download JSON action remains available.
- Registered and exercised the optional page-level read_ideation_catalog and set_ideation_choices tools. Verified a valid choice appears in the UI; invalid read limits and a batch containing an invalid ID fail without applying partial changes.
- Cleared all test review choices. These checks validate a disposable interactive mockup, not a desktop app, real editor, database, external-agent integration, migration, or durable recovery implementation.

The preview remains local. No deployment, push, source checkout edits, or Life Atlas data access was performed for these mockups. External images and optional web fonts require internet access; no private media is used.
