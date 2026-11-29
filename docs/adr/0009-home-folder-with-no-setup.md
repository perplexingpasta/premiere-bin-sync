---
status: accepted
---

# Every saved project mirrors its home folder, with no setup

Until now a project mirrored nothing until someone added a watch folder and chose its settings. The
owner keeps every ad in the same layout (`<Ad>\0 - Export`, `1 - Project Files\<ad>.prproj`,
`2 - Footages`, `3 - Assets`, `4 - Other`), so the setup was the same every time. Now a saved project
with no sidecar mirrors its **home folder** at once: the folder above the project's folder when that
folder's name contains "Project Files", otherwise the project's own folder. Its subfolders become bins
at the top of the project, named exactly as on disk (numbers kept, so Premiere's order matches), with
empty folders included. Per-folder settings are gone; extra folders can be added and each becomes one
wrapper bin.

## Considered options

- **Always one level up**: rejected, because a project saved directly in a folder would mirror that
  folder's parent, which may hold unrelated work.
- **Only the folder holding the project file**: rejected, because in the owner's layout that folder
  holds only Premiere's own files.

## Consequences

A project saved somewhere broad (a drive, the Desktop, Documents, Downloads, the user folder, or a
folder with more than 500 files) would mirror far too much, so that **risky home folder** asks once
before copying. Projects set up by hand before this change keep their sidecar and never get a home
folder.
