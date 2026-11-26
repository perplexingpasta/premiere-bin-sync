# An item is identified by its media path, found by walking the whole project

Premiere's own path lookup, `findItemsMatchingMediaPath()`, returned 114 unrelated items for one
path on 01-10-2026 and moved a real item, and `importFiles()` ignored its target bin that same day.
So the mirror never asks Premiere where something is: it walks every item, reads `getMediaPath()`,
and builds its own index; it imports, then finds the new item in that index and moves it into its
bin itself.

## Consequences

A nodeId only means something within one Premiere session, so the memory stores it as a display
hint, never as identity. The walk costs one pass per cycle (41-98 ms on 360 items), never one per
file. The extra move stays even when `importFiles` honours its bin (as it did in step 5): it costs
nothing then, and it is still right when it does not.
