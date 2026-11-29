---
status: superseded by ADR-0007
---

# Adding a watch folder starts the mirror; only a big import asks first

The v2 panel showed a Preview and waited for Start the first time a project was mirrored. For public
users that extra step read as "nothing happened", and it guarded nothing: removals, renames and bin
deletions wait for a yes anyway (ADR 0004). So adding a folder now starts the mirror at once, and the
only first-time question is for a big import (more than 200 files), where a wrong target would fill
the project with bins to clean up by hand. Pause is remembered per project, so a stopped mirror stays
stopped until someone resumes it.
