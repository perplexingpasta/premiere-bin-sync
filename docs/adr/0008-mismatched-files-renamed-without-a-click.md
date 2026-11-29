---
status: accepted
supersedes: ADR-0006
---

# A mismatched file is renamed on disk without a click

ADR 0006 let the panel rename a mismatched file (a JPEG named `.png`) only when someone clicked
"Rename it for me". The fix is always the same rename, so asking was one more question with only one
sensible answer. The mirror now renames such a file by itself, to the extension its contents show,
then imports it. It still renames only that one file, only when its real type is known, and never
over an existing file: when the new name is taken or the type is unknown, the file becomes a
**problem** instead. This stays the only write the mirror ever makes into a watch folder.
