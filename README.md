# DJ Mode (Myspoti / Orpheon extension)

Suggests the next songs at a **matching BPM**, ordered by how well they mix with the one playing.
Shown on **Home** and under the song's **details**; a tap plays the song.

- Tempos come from Deezer's public API (`bpm`). Songs Deezer has no BPM for are left out.
- Candidates: the playing artist's radio and top songs.
- Settings: BPM range (±4 / 8 / 12 %) and half/double time (70 ≈ 140).
- The extension API cannot edit the queue, so this is a list to pick from, not an automatic queue.

Install: in Myspoti, Extensions > Store (topic `myspoti-extension`), or paste this repository's address in
"Install from an address".

Actions it asks: `playback.events`, `storage`, `network` (api.deezer.com), `home.sections`,
`trackinfo.provide`, `settings.page`.

License: GPL-3.0-only.
