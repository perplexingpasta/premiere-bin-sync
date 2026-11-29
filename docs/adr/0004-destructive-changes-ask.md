---
status: superseded by ADR-0007
---

# Additive changes run by themselves; destructive ones wait for a yes

Creating bins, importing and refreshing changed media run unattended. Removing, re-pointing a
renamed file, deleting a bin and re-filing are held under Needs you until someone answers yes,
because an unmounted drive looks exactly like "every file was deleted", and Premiere's removal path
(park in a scratch bin, delete the bin) had never been exercised on a real project. A removal is
not even proposed until the file has been missing for 5 scans and 60 s, and never for an item used
in a sequence without a separate Remove anyway.

## Consequences

The mirror can never silently empty a project, at the cost of a question per deletion. Answers are
remembered against the path and the file's identity, so the same question is not asked twice. Making
removals unattended would need a proven removal path first.
