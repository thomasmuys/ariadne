# Ariadne ideation and interactive studies

- [Full numbered proposal](ARIADNE-IDEATION.md): 233 stable entries.
- `dist/index.html`: five design studies plus the searchable feature reviewer.
- `build-catalog.cjs`: source for numbered entries; regenerates Markdown and JSON.
- `server.cjs`: read-only static server, bound to loopback.

Run from this directory:

```powershell
node server.cjs 43187
```

Open [the local gallery](http://127.0.0.1:43187/). The preview needs this process to remain running. No package installation or build is required. Regenerate the catalogue with `node build-catalog.cjs` after editing its content. Preserve existing IDs when revising the proposal.

## Interaction map

- Studio: project navigation, note capture preview, task board, external briefing, experiment explanation.
- Paper: editable sample paragraph, name-based suggestion, link acceptance, focus mode, reference navigation.
- Atlas: sample search, item detail page, source link, local connection map and equivalent accessible list.
- Gallery: photos/game filters, image selection, inspector, lightbox, attribution links.
- Review: grouped sample changes, editable proposed wording, accept/reject, conflict example, history and restore.
- Catalogue: all 233 numbered entries, category/type/stage/text/choice filters, Keep/Later/Drop, local persistence, JSON export, Markdown download.

## Boundaries

These are disposable, browser-based design studies inside the planning folder. They do not implement the desktop application, connect to live Ariadne or Life Atlas data, run an AI agent, or implement real history/backup. Sample workspace interactions last for the page session. Catalogue review choices are saved locally in this browser origin and can be exported. Editing a proposal is not approval of a feature or technology.

No Site was registered or deployed. The gallery uses HTML/CSS/JavaScript for portability; this is separate from the recommended production stack.

## External assets

Images and optional Google Fonts load from their original hosts and require internet access. System fonts provide a fallback. The gallery includes source links and credits. No private photos were accessed or copied.

- Frostpunk screenshot: [11 bit studios / Steam](https://store.steampowered.com/app/323190/Frostpunk/). Publisher copyrighted; local design reference, no general redistribution license established.
- Against the Storm key art: [Eremite Games / Hooded Horse / Steam](https://store.steampowered.com/app/1336490/Against_the_Storm/). Publisher copyrighted; local design reference.
- Mountains: [Adrien Olichon / Unsplash](https://unsplash.com/photos/a-snow-covered-mountain-range-under-a-cloudy-blue-sky-TNOa3OLL4Xs).
- Forest: [Michael McKay / Unsplash](https://unsplash.com/photos/an-aerial-view-of-a-forest-in-the-middle-of-the-day-dX-s3arVotU).
- Concrete architecture: [Rowan Heuvel / Unsplash](https://unsplash.com/photos/brutalist-concrete-buildings-against-a-cloudy-sky-AA4WkdJ2SB4).
- Coast: [Ronan Furuta / Unsplash](https://unsplash.com/photos/rocky-coastline-with-calm-ocean-under-an-overcast-sky-tWzAHnh2Grc).
- Photographs are offered under the [Unsplash License](https://unsplash.com/license).
