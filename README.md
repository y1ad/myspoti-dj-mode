# DJ Mode (Myspoti / Orpheon extension)

A DJ that **comments on what plays**, suggests the next songs at a **matching BPM** and can **read its
comments aloud**, in the spirit of Spotify's DJ.

- **Comments**: every 1, 3 or 5 songs, a short line: the song, a fact (album and year, or the tempo)
  and what could follow. Shown as a short message on screen.
- **Voice**: open the extension's page (Extensions > DJ Mode > Open its page), tap *Activate voice* and
  keep the page open while you listen: it reads the comments with the phone's speech synthesis.
  Experimental: it depends on the phone's WebView having speech synthesis, and it only speaks while
  the page is open.
- **Suggestions**: a list on Home and under the song's details, best tempo match first; a tap plays it.
  Tempos come from Deezer's public API; songs Deezer has no BPM for are left out.
- Settings: how often the DJ talks, on-screen comments, voice, the DJ's name, BPM range (4 / 8 / 12 %)
  and half/double time (70 = 140).

Limits of the extension API: it cannot edit the queue or play sound by itself, so the suggestions are a
list to pick from and the voice lives in the page. The mixing between songs is the app's AutoMix.

Install: in Myspoti, Extensions > Store (topic `myspoti-extension`), or paste this repository's address in
"Install from an address".

Actions it asks: `playback.events`, `storage`, `network` (api.deezer.com), `home.sections`,
`trackinfo.provide`, `notify`, `webview.page`, `settings.page`.
