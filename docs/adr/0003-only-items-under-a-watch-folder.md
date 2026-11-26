# The mirror only touches items whose media sits under a watch folder

On 01-10-2026 a spike deleted a pathless subtitle preset by mistake, and a pathless item lives only
inside the `.prproj`, so it could not be recovered. Since then the mirror manages only items whose
`getMediaPath()` lies under one of the project's watch folders; sequences, captions, presets and
any media from elsewhere are invisible to it and can never be moved or deleted by it, even when that
means leaving a mess in place.
