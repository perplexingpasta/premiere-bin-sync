---
status: superseded by ADR-0008
---

# The panel may rename a mismatched file, one file, on a click

Until now the mirror never wrote to the watch folders. A mismatched file (a JPEG named `.png`) only
showed the rename that would fix it, which left a public user to find the file and rename it by hand.
"Rename it for me" now renames that one file to the extension its contents show, only when clicked,
and refuses if a file with the new name already exists. Nothing else in the watch folders is ever
written, moved or deleted by the panel.
