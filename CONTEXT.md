# Bin Sync

A Premiere Pro panel that mirrors folders on disk into project bins, so media dropped in a folder
appears in the project without being imported by hand. It works with no setup, decides safe things
by itself, and asks only in two rare cases. The finished v2 plan, with its verification record, is
archived in `docs/archive/bin-sync-PLAN.md`; the decisions behind its shape are in `docs/adr/`.

## Language

### Folders

**Home folder**:
The folder a project mirrors with no setup at all. If the project file sits in a folder whose name contains "Project Files", it is the folder above that one; otherwise it is the folder the project file sits in. Its subfolders become bins at the top of the project, named exactly as on disk, empty ones included.
_Avoid_: ad folder, parent folder, project folder (that is the folder holding the project file)

**Risky home folder**:
A home folder that is a drive, the Desktop, Documents, Downloads or the user folder, or that holds more than 500 files. The mirror asks once before copying it.

**Extra folder**:
A folder added by hand to one project, beside its home folder. It comes in as one bin named after it, with its subfolders as bins inside. It has no settings of its own.
_Avoid_: watch folder (the general word for any folder the mirror copies)

**Watch folder**:
Any folder the mirror copies into a project: the home folder, an extra folder, or a folder an older project set up by hand.
_Avoid_: watched root, root, source folder

**Skipped folder**:
A folder the mirror has stopped copying into one project: someone pressed Stop syncing on its row, deleted its bin in Premiere, or (for the home folder) answered Don't copy. It shows greyed out in the bin tree with "not syncing", and is copied again only when someone presses Turn back on.
_Avoid_: ignored folder, excluded folder

**Sidecar**:
The file `<Project>.binsync.json` beside a project, naming that project's extra folders and skipped folders, and an older project's hand-made folder setup.
_Avoid_: config, settings file

**Settings**:
The panel's one settings screen: the type colours, the image sequences switch ("Treat numbered images as one clip", off by default), and the switch that shows the developer tools. The same on every project on this PC.
_Avoid_: config, preferences, settings.json

**Wrapper bin**:
A bin at the project root, named after a watch folder, that holds everything from it. Every extra folder has one; the home folder never does.

**Type colour**:
The colour label an item gets from its kind of media (video, audio, image, graphic, image sequence), the same in every project and changeable in Settings. Set once, when the item comes in; a colour picked by hand in Premiere is never changed back.
_Avoid_: folder colour, label (alone)

**Hand-made setup**:
How projects set up before the redesign chose their folders: each watch folder with its own target, subfolder mode, file types and folders to skip. Such projects keep working as they were; no new project gets one.
_Avoid_: old config, legacy settings

**Target**:
In a hand-made setup only: where a watch folder's media goes in the project: a wrapper bin, the project root, or an existing bin.
_Avoid_: destination

**Loose files bin**:
In a hand-made setup only: for a watch folder targeting the project root, the bin for files sitting directly in the folder, not in a subfolder.
_Avoid_: root bin

**Subfolder mode**:
In a hand-made setup only: how a watch folder's subfolders become bins: `nest` (one bin each, nesting kept), `flatten` (all into the target), or `ignore` (not read).

### What the mirror knows

**Memory**:
What the mirror remembers about one project: which files it placed, where, and the answers it was given.
_Avoid_: state, state.json

**Project index**:
Every item in the open project with its media path and bin, read fresh by walking the whole project.

**Tracked item**:
A project item the mirror's memory accounts for, whether it imported it or adopted it.

**Adoption**:
Recording an item that was already in the project at a watched media path, exactly where it is, instead of importing it again. An item someone drags back in after removing it is adopted, and tracked again.
_Avoid_: dedupe, match

**Mirror bin**:
A bin the mirror created itself. The only kind of bin it may ever delete.
_Avoid_: managed bin

**Left out**:
A tracked item someone removed from the project in Premiere. It is never added back by the mirror, and nobody is asked about it.
_Avoid_: ignored, excluded

**Pathless item**:
A project item with no media file behind it, such as a sequence, a caption or a subtitle preset. Invisible to the mirror.

### Files on disk

**Settled file**:
A file whose size and modification time were the same in two scans in a row, and so is safe to touch.

**Junk file**:
A file that is never media and never mentioned: Mac leftovers (`._` files, `.DS_Store`), Premiere's own project, cache and preview files, half-written downloads.
_Avoid_: hidden file

**Mismatched file**:
A file whose contents contradict its extension (a JPEG named `.png`). The mirror renames it on disk to the type its contents show, then imports it. When its real type is unknown, or the new name is taken, it is a problem instead.
_Avoid_: corrupt file

**Offline folder**:
A watch folder that cannot be read, or reads as empty while the memory holds files. Skipped, and never a reason to remove anything.
_Avoid_: missing folder, unmounted

**Removal grace**:
How long a tracked file must be missing from disk (scans and time) before its item may be removed.

**Mass removal**:
More than 10 items due for removal at once, which is usually an accident (an unplugged drive, a renamed folder). Held as a question instead of done quietly.

### What the panel shows and asks

**Cycle**:
One pass of the mirror: scan the folders, read the project index, plan, and apply.

**Bin tree**:
The main screen's picture of every watch folder as the bins it becomes, with live file counts. Skipped folders show in it greyed out. The home folder's row is marked **home**, an extra folder's **added**.

**Colour key**:
The one line under the bin tree showing the type colours new items get. Clicking it opens Settings.

**Question**:
One of the only two things the panel asks, each a single yes or no: a mass removal, and a risky home folder. Everything else is decided by the mirror.
_Avoid_: approval, Needs you, card

**Problem**:
A file that could not be added (broken, refused by Premiere, a mismatched file with no fix) or a check that failed. Shown as one line under the status (the **problems line**, "2 files couldn't be added"), which opens the list. Listed with Try again and Show in Explorer; never waits for an answer, and Hide takes it off the list until it happens again for a new reason.
_Avoid_: error card, gave up, flagged

**Paused**:
The whole mirror stopped for one project because someone pressed Pause. Remembered for that project on that machine until someone presses Resume. Never used for any other reason the mirror is not running.

**Activity**:
The plain-sentence record of what the mirror did, newest first. The full log file behind it is for bug reports.
_Avoid_: log (that is the file)

**Remove folder**:
Taking an extra folder off a project. Its items and bins stay in the project as they are.
_Avoid_: unwatch, stop watching

**Developer tools**:
Buttons for testing the mirror on a throwaway project (self-test, project index, forget the memory, spikes). Hidden unless switched on in Settings.

### Working on the tool

**Throwaway project**:
A Premiere project made only for testing, which nothing is lost by changing. The live project B2A4_26 is never one.
_Avoid_: test project, sandbox

**Spike**:
A guarded probe that tries a Premiere API inside a throwaway project before any real code depends on it.
