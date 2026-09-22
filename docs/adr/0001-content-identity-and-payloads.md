# Stable item identity and bounded typed payloads

Content links must survive renamed titles, moved memberships, changed providers,
and replacement resource representations. Use independently generated UUIDv4 item
IDs and the exact durable encoding `ariadne:item:<lowercase-uuid>`; titles, paths,
provider keys and resource-object IDs never form an item identity. The content
module owns a common envelope and seven explicit version 1 payloads, with no type
registry. A minimal source is a title and absolute HTTP(S) URL.

Title/path keys would break links; provider keys would couple local identity to
external catalogs; a broad plugin registry adds unneeded migration and validation
variation. Unknown types or payload versions produce an unsupported read result
containing the exact raw envelope. Invalid known payloads also retain that raw
record. Neither result is silently coerced, rewritten, or reset.

Schema version 3 adds the content table and immutable-ID constraint after the
unchanged released migration 2. Existing metadata and synthetic prior-fixture
content remain intact, with the established protected pre-upgrade snapshot and
same-file recovery. Changing an existing payload requires a new payload version,
explicit migration and retained fixture. The note's initial plain text is a
foundation record, not the editor document schema (#25); that later adoption must
preserve text through an explicit migration. No application writes are exposed
until shared operations and atomic history (#27/#28) exist.
