# Versioned editor document (#25)

The content module owns note payload version 2:

```json
{
  "editor": {
    "formatVersion": 1,
    "document": {
      "type": "doc",
      "content": [
        {
          "type": "paragraph",
          "content": [{ "type": "text", "text": "Hello" }]
        }
      ]
    }
  }
}
```

`payloadVersion` distinguishes a note from the old version 1 `{ "text": "..." }`
record. `formatVersion` distinguishes the structured document vocabulary inside
the note. Both are application versions, independent of Tiptap releases. The
content module's public `parseEditorDocument`, `plainText`, `exportEditorDocument` and
`documentFromPlainText` functions validate and convert without renderer, SQLite,
or ProseMirror dependencies. Tiptap's existing StarterKit/TableKit node names
form the narrow adapter vocabulary; it is not the persistence authority.

Version 1 recognizes `doc`, `paragraph`, heading levels 2/3, bullet and ordered
lists, list items, block quotes, code blocks, horizontal rules, hard breaks,
tables/rows/cells/headers, text, and bold/italic/strike/code marks. The
`itemReference` inline node reserves a stable `itemId` (canonical UUIDv4) and a
display `label`; changing a title does not change the target ID. The reference
has no resource-original ID, URL, lookup side effect or automatic navigation.
The current editor proof does not insert or display references. Later rich-note
work must add an explicit Tiptap extension before opening reference-bearing
documents in the editor, preserving the node through edits.

Unknown format versions, node types and marks return `unsupported` with the
exact raw `ContentRecord`; malformed known nodes return `invalid` with that
record. Neither read path rewrites or drops bytes. A future Tiptap adapter must
refuse to edit such records. Plain text follows document order: adjacent blocks
are separated by LF, table cells by tabs, hard breaks by LF, and references by
their display label. Marks do not affect extraction. Search/export may derive
text from this function but must not write it back as canonical content. The
export adapter offers plain text and pretty versioned application JSON. It
validates before exporting; neither output is a write authority. HTML/Markdown
adapters can later consume the same validated tree without changing storage.

Schema 4 upgrades supported v3 note text inside the existing reserved SQLite
transaction, after a verified v3 snapshot. It maps each LF-delimited line to a
paragraph, preserving empty lines and Unicode. Invalid version 1 notes abort the
upgrade, preserving both version markers and all rows. Recover by repairing the
old file or restoring the snapshot into a separate profile; never reset it.
No production write endpoint, authorization operation, history, resource import,
keyboard/focus state or user screen changes. Removing the proof UI leaves the
document records intact; removing this format later requires a new, versioned
conversion that retains history and references.
