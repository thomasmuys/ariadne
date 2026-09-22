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

**Resource object**: An immutable managed original that content or retained
history can reference. It is distinct from the identity of the referring item.
_Avoid_: Item, attachment copy

**Provider identity**: An external provider's key for its own record. It is
provenance or lookup information, not an Ariadne item's identity.
_Avoid_: Item ID
