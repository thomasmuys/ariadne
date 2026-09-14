# Game Catalog

Life Atlas keeps thinking in Markdown and the bulk game catalog in SQLite.
Open this repository root as the Obsidian vault. Start at [[Home]].

## First setup on another computer

Install Git and Python 3.12 or newer, obtain the full repository, then run from
the repository root in PowerShell:

```powershell
./atlas.ps1 setup
```

Setup installs the pinned Python dependency in `.atlas-local/venv` and restores
the tracked database snapshot. Initial dependency installation needs internet.
Subsequent catalog use is local and does not contact Steam or any cloud service.
An existing managed working database is preserved.
Setup also configures this repository's Git packing: a 1 GiB large-file threshold
and one packing thread. These measured settings allow efficient snapshot deltas
without changing global Git configuration.

On macOS/Linux, create a Python virtual environment, install
`System/Tools/requirements.txt`, then run `python System/Tools/atlas.py setup`.
The Python commands accept the same arguments as the PowerShell wrapper.

## Find, count, and link games

```powershell
./atlas.ps1 find --title "Frostpunk"
./atlas.ps1 game --id 323190
./atlas.ps1 count --tag "Automation" --tag "Incremental"
./atlas.ps1 find --tag "Automation" --tag "Incremental" --limit 10
./atlas.ps1 note --id 323190
./atlas.ps1 stats
./atlas.ps1 verify
```

Repeated tags mean **all tags**, with case-insensitive matching. Counts describe
this imported dataset, not the entire current Steam store. Records without tags
do not match tag filters. Title search returns candidates; select an ID when
several match. IDs identify source store entries, which can include editions,
bundles, demos, and passes rather than distinct underlying games.

`note` creates a small reference such as [[Knowledge/Games/Steam 323190|Frostpunk]].
Use ordinary wikilinks from a design note, then explain what inspires the design.
Only explicitly requested games become notes. Running `note` again updates the
marked catalog summary while preserving human commentary and custom aliases.
Keep personal thinking outside the `atlas:metadata` comment markers.

Organizations can be materialized using `note --organization` with the exact
source path returned by game lookup. Their filenames use stable source identity;
friendly names appear in titles and aliases.

## Save database changes in Git

The working database is `.atlas-local/games.sqlite` (ignored). The portable,
consistent snapshot is `System/Data/games.snapshot.sqlite` (tracked).

```powershell
./atlas.ps1 checkpoint
git status --short
```

Commit the snapshot together with the relevant import summary. Ordinary note
edits need only a normal Git commit. A checkpoint is not itself a Git commit.
The initial catalog checkpoint took about two minutes on this computer. After
committing substantial database updates, `git gc` packs their history; a measured
single-record change added about 18 KB after packing. Costs vary with the change.
Stop external database writers before checkpoint or restore. Catalog imports are
serialized; concurrent queries are supported. Arbitrary SQL insertion/deletion
is outside the current write interface and checkpoint rejects changed table
counts until a validated import registers them.

After switching branches or checking out another snapshot, commands refuse stale
working data. Run `./atlas.ps1 restore` explicitly. It preserves the current live
database under `.atlas-local/recovery/` before restoring the selected snapshot.
To restore a separately saved older snapshot, use
`./atlas.ps1 restore --from-snapshot <path>`; then checkpoint if adopting it.
Recovery copies are local and ignored by Git. Keep them until no longer needed.
Never resolve a binary database merge conflict by guessing which copy to keep.

## Refresh from the retained source

```powershell
./atlas.ps1 import --source <games-research-path> --commit <commit-id>
./atlas.ps1 verify
./atlas.ps1 checkpoint
```

Import replaces the normalized catalog from a fixed Git revision and preserves
the prior live database in recovery. It retains original Markdown bytes and
metadata inside SQLite. Human reference notes remain separate and unchanged.
Check source provenance, counts, warnings, and the Git diff before committing.

Original source repositories remain intact; their history is not flattened into
this vault. See [[System/Migration Report|Migration report]] for provenance and
measured storage cost. Git protects committed states; off-device backup is not
configured. No review scraping, automatic refresh, or cloud synchronization runs.
