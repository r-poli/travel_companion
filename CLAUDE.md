# CLAUDE.md - Photo Atlas (unified app)

> **Two apps live in this repository.** This file is about Photo Atlas (`photoatlas/`, `tests/test_*.py`).
> For the website, Travel Companion (`index.html`, `guide/`, `flights/`, `account.js`, `lib.js`, `db/`, `tests/web`,
> `tests/db`), read `HANDOVER.md` and then `BACKLOG.md` before changing anything. The two apps share no code.
> Three things from there that hold from the first minute: every feature is proposed to the owner and approved
> before it is built; the items the owner rejected are listed in `BACKLOG.md` and are not to be built; who may see
> what is decided by the database script in `db/` and its tests in `tests/db`, never by the page.

One app for one person's photo archive on Windows: backup, viewing, map and trips. It
replaces three older ad-hoc tools (a backup script, a one-off folder reorganiser and a
single-HTML viewer). PHOTOATLAS.md (called README.md until 15 December 2026, and still called "the README" below) is the end-user guide and has a "For developers" section;
this file is the full developer context.

**This file is public** (it is in the repository). It must not hold anything personal: no
names, no real paths, no real file names or coordinates. The owner's own context (who they
are, their hardware and folders, open questions, how they want to be worked with) is in
`CLAUDE.local.md`, which is git-ignored and loaded by Claude Code next to this file. The three
older tools, with their handovers, are kept only in the owner's local copy under `legacy/`
(git-ignored); read the relevant handover there before porting a feature from them.

## What the app is for

1. Every photo in two places at all times, without paid cloud storage.
2. A phone's cloud free tier (for example Google Photos) only as a rolling buffer between backups.
3. Old photos selectable, geotagged and put back on the iPhone (not built: see phase 4).
4. One simple app for someone who does **not** want to run Python or type commands: a desktop
   shortcut, buttons, a Settings page and a Help page only.

## Design decisions

- **Form:** local Python web app, started by a desktop shortcut (`pythonw -m photoatlas`),
  shown in its own window (Edge/Chrome `--app` mode). No `.exe`, no build step.
- **Naming convention is the rule**, for the existing archive and for new imports:
  `<archive>\YYYY\YYYY_MM\YYYY_MM_DD_HHMMSS_source[_label][_N].ext` (see `photoatlas/naming.py`).
  The **place comes from the label in the file name**; the Map reads the label and looks each
  distinct place up once.
- **In scope:** backup health checks and reminders, trips and search, videos and Live Photos.
- **Out of scope (decided):** suggested phone shortlist; setting a place by hand; "On this day".
- **Deleting** was out of scope and is now in: the user's own Delete (phase 9b, built) and the
  Duplicates screen (phase 9c, built). Both go through `photoatlas/remove.py`, the only
  place where the app deletes files.
- **Export for phone gives the original file** (phase 9d, built): full quality and size, never
  converted, resized or written into. It stops at a folder on the PC; getting the files onto a
  phone is the user's step. It is not phase 4 (no place is added, nothing is sent to a phone).
- **Phone and Organise are set aside** (phases 4 and 5): their tabs stay as placeholders. Ask
  the owner before removing the tabs.
- **Personal data is separate from the code** (see "Personal data and the repository").

## Phases

| # | Content | State |
|---|---|---|
| 1 | Foundation: settings page, catalog, scanner, launcher/shortcut, Home tab | **built** |
| 2a | Library: timeline grid, month list, filters, viewer, thumbnails | **built** |
| 2b | Map and Places screen (label lookup with review, GPS pins, approximate pins) | **built** |
| 3a | Backup tab: import from the iPhone and from a folder by the convention, run history | **built** |
| 3b | Second drive: additive copy, quick and byte-for-byte check, the "safe to clear" verdict, health checks, opt-in reminder (Windows scheduled task) | **built** |
| 4 | Phone tab: pick, set place, queue; the iOS Shortcut API unchanged | set aside |
| 5 | Organise tab: preview, apply, undo | set aside |
| 6 | Trips (found automatically, homes, rename, hide) and the Library search box | **built** |
| 7 | Videos and Live Photos: playback with seeking, clip of a Live Photo, video thumbnails and lengths, Type filter | **built** |
| 8 | Help page, personal data out of the app folder, repository files (licence, notices, ignore list) | **built** |
| 9a | Favourite (heart) and Best photo (star): marks, Show filter, search words, the iPhone's hearts at import (best effort) | **built** |
| 9b | Delete (viewer and Select mode, always after a pop-up; Recycle Bin; second drive at the next copy; not re-imported; a list) and Select (several photos: mark or delete) | **built** |
| 9c | Duplicates screen (exact copies with a proposed keeper, look-alikes side by side; the ones not kept are deleted through `remove.py`; marks move to the kept photo) | **built** |
| 9d | Export for phone: the original files of chosen photos (selected, all Favourites, all Best photos) copied byte for byte into a folder the user names | **built** |
| 9e | Sort by size (Library: biggest files first, in steps of 200 tiles); slideshow in the viewer | **built** |
| 10 | Android phone (or a camera) over the cable, read through Windows' own shell; the verdict and the reminder count any phone; Favourites and Best photos as tabs of their own | **built** |

## Architecture

```
Desktop shortcut -> pythonw -m photoatlas -> local server 127.0.0.1:8000 -> app window
                                              |
   settings.json + catalog.sqlite + thumbs     archive drive (read-only scan)
   (the user's data folder, outside the code)  +--> copy of catalog in <archive>\_photoatlas\
```

| File | Role |
|---|---|
| `photoatlas/__main__.py` | start server, open window, stop when the window is gone; `--make-shortcut`, `--no-window`, `--port`, `--data`, `--remind` |
| `photoatlas/settings.py` | the data folder (`data_dir`, `default_data_dir`) and its `settings.json` (archive, mirror, port, remind, remind_days, homes, export) |
| `photoatlas/naming.py` | the convention, date order of trust, source rules (ported from `organise_foto.py`) |
| `photoatlas/metadata.py` | date taken / GPS / camera: exifread if installed, else Pillow (JPG only); MP4/MOV header parser (date, GPS, model, length) |
| `photoatlas/catalog.py` | SQLite schema, `summary()` for Home, `backup_to()` |
| `photoatlas/scanner.py` | two-stage scan (look, read), move detection, `ScanJob` background thread |
| `photoatlas/library.py` | Library queries: months with counts, items of a month, one item's details; the search (`_word`, `_where`); the marks (`MARKS`, `set_marks`); the order by size (`PAGE`, `WEIGHT`) |
| `photoatlas/trips.py` | trips worked out from dates and positions (`find`), the user's titles / hidden trips, one trip's photos and map points, the home suggestion |
| `photoatlas/thumbs.py` | thumbnails (`<data>/thumbs`), in-memory JPEG copies of HEIC/TIFF for the viewer, `ThumbJob`, `save_frame` (a video's picture, sent by the page) |
| `photoatlas/importer.py` | the only code that adds files to the archive: fetch, check, fingerprint, name, file; `FolderSource`, `ImportJob`, run history |
| `photoatlas/iphone.py` | `PhoneSource`: the iPhone camera roll over the cable (pymobiledevice3, asynchronous, read-only); `favourites` / `read_hearts` (the phone's hearts) |
| `photoatlas/portable.py` | `PortableSource`: an Android phone or a camera over the cable (a Windows "portable device", no drive letter), read-only; `Helper` (talks to the PowerShell helper in JSON lines), `NoDevice`, `available`, `find` |
| `photoatlas/portable.ps1` | the helper: finds the devices under "This PC" through `Shell.Application`, lists what is under `DCIM`, has Windows copy one file into an empty folder. Plain ASCII; never deletes, moves or renames |
| `photoatlas/mirror.py` | the only code that writes on the second drive: additive copy + quick check (`run_copy`), byte-for-byte check (`run_deep`), `MirrorJob`, run history |
| `photoatlas/remove.py` | the only code that deletes a file: the user's Delete (`plan`, `run`; with `keep` for duplicates), the Recycle Bin (`discard`, `has_bin`, `to_bin`), the same deletions on the second drive (`sweep`), the list (`listing`), `was_deleted` for the importer |
| `photoatlas/duplicates.py` | finds duplicates and deletes nothing: the search (`find`, `DupJob`: sha256 of same-size files, `look_of` for photos), the groups (`exact` with `_best`, `similar`), `skip`, `listing` |
| `photoatlas/export.py` | the only code that writes photos outside the two drives: the files of chosen photos (`files`, `plan`), the folder check (`folder`), the copy (`run`, `_target`, `_copy`), `ExportJob` |
| `photoatlas/health.py` | the verdict and the health list, worked out from the catalog's records only (`facts`, `verdict`, `checks`, `overdue`) |
| `photoatlas/reminder.py` | opt-in Windows scheduled task (`schedule`), `--remind` entry (`run`): a message box when the iPhone backup is overdue |
| `photoatlas/geocode.py` | the only outbound call about photos: place label text -> Nominatim search, 1 request / 1.1 s |
| `photoatlas/places.py` | `places` table logic: listing, lookup (`LookupJob`), set / skip, map points, photos of a pin or bubble |
| `photoatlas/server.py` | stdlib `ThreadingHTTPServer`, JSON API, pictures, video streaming with `Range`, folder chooser, window watcher |
| `photoatlas/web/index.html` | shell, Home, Settings, Help (static text), Map/Places markup, place chooser dialog, all CSS; plain JS, no build step |
| `photoatlas/web/library.js` | Library timeline and viewer (`Lib.view(items, index)` and `Lib.tile(item, click)` are reused by the Map and Trips), video player, `Frames` (grabs a video's picture), `Del` (the delete pop-up), `Exp` (the Export dialog `#exdlg`), the slideshow (`startShow`, `endShow` in `Viewer`) |
| `photoatlas/web/map.js` | Map (clusters, thumbnail pins, place bubbles), Places review, chooser dialog |
| `photoatlas/web/trips.js` | Trips tab: cards, one trip (small Leaflet map, photos by day), the Home dialog (also opened from Settings) |
| `photoatlas/web/backup.js` | Backup tab: verdict, "Back up now", imports, second-drive copy and checks, progress, earlier runs |
| `photoatlas/web/duplicates.js` | Duplicates tab: the search and its progress, exact copies (keeper, "Keep this one", delete one group or all), look-alikes (ticks, "These are different photos"); deletes only through `Lib.del` |
| `photoatlas/web/vendor/` | Leaflet 1.9.4 and leaflet.markercluster 1.5.3, copied in (no CDN at run time) |
| `photoatlas/shortcut.py` | creates `Photo Atlas.lnk` through PowerShell / WScript.Shell |
| `Setup.bat`, `Photo Atlas.bat` | one-time setup (pip + shortcut); fallback launcher |
| `tests/` | `test_phase1.py`, `test_phase2.py`, `test_phase2b.py`, `test_phase3.py`, `test_phase3b.py`, `test_phase6.py`, `test_phase7.py`, `test_phase9a.py`, `test_phase9b.py`, `test_phase9c.py`, `test_phase9d.py`, `test_phase9e.py`, `test_phase10.py`, `test_data_folder.py` (unittest), `sample_archive.py` (synthetic archive builder; `build_trips` = a home, three trips, a day out, a long stay; `mp4()` writes small videos that really play; `build_videos` = two videos, a Live Photo, an unplayable file; `textured()` = a picture with something in it, `build_duplicates` = exact copies and look-alikes) |
| `LICENSE`, `photoatlas/web/vendor/THIRD_PARTY.md`, `.gitignore` | MIT; the Leaflet and markercluster notices; what stays out of the repository |

Dependencies: `requirements.txt` has `exifread` (pure Python), `pillow`, `pillow-heif`. Each is
optional at run time: without exifread only JPG metadata is read, without Pillow no pictures,
without pillow-heif no HEIC. `requirements-iphone.txt` has `pymobiledevice3==11.69.1` (53
dependencies), installed by `Setup.bat` as a second step that may fail without stopping setup;
without it the iPhone button is disabled and "From a folder" still works. Development and the
tests do not need it (the tests use a stand-in). Phase 4 would add `piexif`.

### Personal data and the repository (phase 8)

- **Data folder** (`settings.data_dir()`): `PHOTOATLAS_DATA` / `--data` when given; else
  `<code folder>/data` when an earlier setup left a `settings.json` there; else
  `%LOCALAPPDATA%\PhotoAtlas` (`$XDG_DATA_HOME` or `~/.local/share` elsewhere). It holds
  `settings.json`, `catalog.sqlite`, `thumbs/`, `photoatlas.log`, `reminder.json`. The code folder
  holds nothing personal, so it can be replaced by a new download or published as it is.
  `/api/status` carries the folder as `data`; Settings and Help show it.
- **Never in the repository** (`.gitignore`, checked by `test_data_folder.py`): `data/`, `_dev/`,
  `legacy/`, `*.zip`, `CLAUDE.local.md`, `.claude/settings.local.json`, and every photo and video
  type (the two Leaflet PNGs are the exception).
- Docs, tests, comments and examples use made-up names and places only.
- **Help** is static text in `index.html` (`#p-help`, `<details>` per topic). When a screen or a
  message changes, change the Help topic and the README section with it.

### Library (phase 2a)

- One tile per shot: `library.SHOWN` = photo/video, not missing, `twin_of IS NULL`.
  `catalog.link_twins()` (run at the end of every scan's look stage) points a RAW (`cr2`, `dng`)
  or clip (`mov`, `mp4`) at the photo with the same path stem; JPG is preferred as the lead.
- Timeline: `/api/library/months` gives month + count, newest first, undated (`''`) last. The page
  lays out every month section with a computed pixel height and fills only sections near the
  screen (IntersectionObserver), emptying them again when they leave. Tile size is set in pixels
  through CSS variables; do not switch to `aspect-ratio` (the old Atlas found Chromium collapsing
  rows with thousands of tiles).
- Thumbnails: `<data>/thumbs/<id // 1000>/<id>-<mtime>-<size>.jpg`, 320 px short side, EXIF
  orientation applied, never enlarged. Keyed by catalog id, so a rename keeps them. Made on first
  view or by the "Make all thumbnails" job. Served from cache even when the drive is unplugged.
- Viewer: JPG/PNG are streamed byte for byte; HEIC/TIFF are converted to JPEG in memory (last 6
  kept); RAW-only shows a message; videos are played (phase 7). Nothing is written next to the
  originals.
- `thumbs.source_path()` refuses any path that resolves outside the archive.

### Map and Places (phase 2b)

- Two kinds of marks. **GPS pins**: every shown photo with `lat`/`lon` from the file, clustered
  (`leaflet.markercluster`), thumbnail pins at the bottom level. **Place bubbles** (dashed): one per
  label, counting only that label's photos *without* GPS, at the label's looked-up position. A file's
  own GPS always wins; `map_points()` keeps `total = gps + by name + without`.
- `places` table: `label` (primary key, case-insensitive), `state`, `lat`, `lon`, `name`, `updated`.
  States: no row = `new` (not looked up), `found` (automatic), `fixed` (chosen by the user),
  `none` (nothing found), `skip` (not a place). Only `found` and `fixed` reach the map.
  "It is a place" deletes the row, so the label is `new` again.
- Lookup: `LookupJob` asks once per label that has no row; `query_for()` turns hyphens into spaces,
  `fallback_query()` retries with the part before `---`. A network error stops the job and leaves
  the remaining labels `new`. `geocode.parse()` drops odd rows and repeated names.
- Tiles: OpenStreetMap standard tiles by default, Esri World Imagery as "Satellite". CARTO's free
  basemap (the old Atlas default) now answers "API key required" and is not used. The OSM tile
  server is fine for one person's use; do not add bulk tile downloads or an offline tile cache.
- A pin opens the viewer on the GPS photos currently in view (nearest 300 at most); a bubble opens
  that label's photos without GPS. The viewer's "Show on map" calls `/api/map/position` and
  `MapView.show()` (zoom 16 for GPS, 11 for a place, with a short ping).
- Labels come from file names: never put one into HTML as a string. `map.js` builds elements with
  `h()` and passes Leaflet tooltips as elements.
- Tests swap `App.search` for a stand-in; the unit tests never touch the network.

### Import (phase 3a)

- A source gives `Item`s (`key`, `name`, `size`, `mtime`, `group`) and can `fetch` one into a file.
  `FolderSource` walks a folder; `PhoneSource` lists `/DCIM/*/*` on the iPhone. Photos, videos and
  sidecars are taken; anything else is counted as ignored and left alone.
- Per run: `scanner.look()` first (so the catalog knows what is on the drive), list the source,
  drop items whose `key` is in `import_seen`, then per group: fetch to `<archive>/_incoming/pa-*`,
  compare the size, sha256, skip content the archive already has, name the rest, move into
  `YYYY/YYYY_MM/`, add the catalog row with its sha256 and metadata, commit. A later scan finds
  nothing to add or change.
- **Duplicates without hashing the whole archive:** `_known()` looks for the sha256 in the catalog,
  then fingerprints only catalog files with the *same size* and no sha256 yet, storing what it
  computes. The scan resets a file's sha256 when its size or date changes.
- **Names:** date = date taken, else a date with time in the name, else the video header, else the
  source's modified date (a day-only date in the name wins over a modified date on another day;
  nothing usable = the import time). Source = `certain_source` / camera model, else `iphone`
  (phone) or `unknown` (folder). `_2`, `_3` when the base name is taken by any file type in the
  month folder. No label is written at import.
- **Groups:** files with the same folder and base name at the source (Live Photo + clip, photo +
  `.AAE`, RAW + JPG) share one name; the photo whose date could be read names the group. A member
  that arrives in a later run joins its sibling if that sibling is filed by the convention.
  `IMG_E1234` (the edited version) is its own group and gets a counter.
- **Never overwrites:** `_place()` refuses an existing name. Failures leave no file behind, are not
  recorded as seen and are retried next run; 5 failed groups in a row stop the run ("stopped
  answering"). Less than the group's size + 200 MB free stops it ("drive is full").
- `_incoming` holds only `pa-*` temporary files; leftovers are cleared at the start of a run.
- An import and a scan never run together (both 409 the other). The window watcher treats a running
  import as busy, and exit waits up to 30 s for the file in flight.
- iPhone: `PhoneSource` owns one asyncio loop in the job thread and runs each call to completion.
  Checked against the **source** of 11.69.1 (wheel unpacked in `_dev/pkgcheck`, not installed):
  `create_using_usbmux()`, `AfcService.listdir/isdir/stat/pull/aclose` are coroutines, `stat()`
  gives `st_size`, `st_ifmt`, `st_mtime` (datetime), `pull(src, dst, progress_bar=False)` writes one
  file. Errors are mapped by class name in `iphone.REASONS`. The device identifier is not read.
- Phase 4 note: the old tool skipped picker copies that came back through the camera roll
  ("picked", by sha256 of the files in the to-phone folder). Add that check to `_known()` then.

### Second drive, checks, verdict (phase 3b)

- **Own additive copier, not robocopy** (changed from the plan): `robocopy /E` overwrites the mirror
  copy when the archive file changed, which would spread a damaged file. `mirror.run_copy` lists
  both folders, copies only files the mirror **lacks** (`name.pa-part`, then rename; the modified
  date is kept), and never replaces anything there. The one thing it removes is the copy of a
  file the user deleted in the app (phase 9b, `remove.sweep`). Leftover `*.pa-part` files are the
  app's own and are cleared at the start. `_incoming` and the scan's skip list are not mirrored;
  the catalog copy is written to `<mirror>\_photoatlas\`.
- **Quick check** (end of every copy): every archive file must be on the mirror with the same size.
  Counts `missing`, `different`, `extra` (on the mirror only; reported, never a failure), `failed`.
- **Deep check** (`run_deep`, own button): sha256 of both copies, two reader threads. Equal ->
  `files.sha256` and `files.verified` (timestamp) are stored; different -> `verified = NULL` and the
  problem line names the damaged side when a stored sha256 matches one of them. Files never
  checked, then the oldest checks, go first, so a stopped run carries on. Commits every 2 s.
- **Is the mirror behind?** `meta.generation` is a counter bumped by the importer (new files) and
  by the look stage (added / changed / moved). Each `mirror_runs` row stores the generation it
  copied; `health.facts()["pending"]` is `generation > last good copy's`. `run_copy` runs
  `scanner.look()` first and stores the generation after it. Do not go back to comparing
  timestamps: an import and a copy can finish in the same second.
- **Verdict** (`health.verdict`, codes): `unset`, `single` (no mirror set), `problem` (last copy had
  missing / different / failed), `pending`, `phone` (the most recent import of a phone did not run
  to the end), `safe` (last copy good, nothing pending, and the most recent import of each kind of
  phone ever backed up is complete), `match` (the same without any phone import). "Phone" is the
  iPhone or an Android phone (`health.PHONES`, phase 10). Only `safe` says "Safe to
  clear Google Photos". The deep check is not required for `safe`; it has its own health line
  (share of files verified in the last 365 days). The verdict needs no drive to be connected.
- **Back up now** (`App.start_backup`): a chain thread running the iPhone import (when
  `phone_ready()`), the Android import (phase 10: only once one was run here before) and then
  the copy (when the mirror is connected). The copy runs even when the
  import failed (the second drive should still catch up); the verdict is then `phone`. One drive job at a time: scan, import, copy, deep check and the chain 409 each other
  (`App.drive_job()`); `/api/backup/cancel` and `/api/mirror/cancel` stop whatever runs.
- **Reminder**: off by default. The Settings switch calls `reminder.schedule()`, which registers
  the task "Photo Atlas reminder" for the current user through PowerShell (`Register-ScheduledTask`,
  daily 19:00, no elevation, `pythonw -m photoatlas --remind`). If Windows refuses, the switch
  stays off and the page shows the reason. `--remind` shows a Yes/No message box (ctypes) when the
  last complete iPhone import is older than `remind_days`, at most every 3 days
  (`<data>/reminder.json`), and starts the app on Yes. **Tests and development never create the
  task**: tests replace `app.schedule` / pass `run=`.
- If phase 5 (Organise) is ever built: a rename on the archive leaves the old name on the mirror
  and copies the new one, so the mirror needs the same renames applied first.

### Search and Trips (phase 6)

- **Search** (`library._where(con, place, source, q)`): at most 6 words, all must match. A word is a
  year (`2019`), `YYYY-MM[-DD]` with `-_/.`, a month name (English, 3-letter, Italian), `video`, or
  text matched with `LIKE` (wildcards escaped) against `relpath` and `source`. Text also matches
  **places**: labels whose looked-up `places.name` or label contains the word, and photos whose own
  GPS lies within `NEAR_KM` (10 km, a box) of such a place. The places are resolved first (200 at
  most) and turned into `label IN (...)` and `BETWEEN` terms, so the files table is scanned once.
  No reverse geocoding: a GPS photo is only findable by place if some label put that place on the map.
- **Trips are computed, not stored** (`trips.find`): every shown photo with a day and a position
  (own GPS, else its label's `found` / `fixed` place). A day is *away* when a photo is more than
  `AWAY_KM` (50) from **every** home; a run of away days with gaps of at most `GAP_DAYS` (2) days
  without away photos, and no home-only day in between, is a trip when it has `MIN_DAYS` (2) away
  days. Days with no positioned photo are neutral. Title = the up to 3 most frequent place names
  (label words; for GPS-only photos the nearest known place within `NAME_KM`; `skip` labels are
  ignored), else "Trip". `n` counts every photo in the span, positioned or not.
- **Homes** are a setting (`homes`: up to 10 `{lat, lon, name}`), saved at once by
  `POST /api/trips/homes`; `save_settings` carries them over because the Settings form does not send
  them. Several homes exist because the user has lived in several towns: with one home, those years
  become one huge trip. Trips longer than `LONG_DAYS` (45) are flagged `long` and the page offers
  "I lived here". With no home, `listing()` returns no trips and a `suggestion` (the half-degree
  square with the most photo days).
- **The user's notes** (`trips` table: `start`, `end`, `title`, `hidden`) attach to any computed trip
  that shares days with the note, so a title survives new photos that lengthen the trip. Writing a
  note replaces the notes that overlap it; a note with no title and not hidden is removed.
- Trips are identified by their start day in the API. `detail()` gives the trip, its items (oldest
  first, the Library's item shape), `gps` rows `[id, lat, lon, away]` (thinned to 1,500) and
  `places` bubbles; the small map zooms to the away points only.
- `MapView.choose(place, save)` reuses the place chooser dialog for picking a home; `Lib.search(text)`
  opens the Library with a search.

### Videos and Live Photos (phase 7)

- **Length**: `metadata.read_video` reads `mvhd` timescale and duration into `files.duration`
  (seconds). The v7 migration resets `meta_state` of videos, so the next scan fills it in.
- **Item shape** (`library.ITEM`, shared by Library, Map and Trips): `id, name, ext, kind, date,
  label, mtime, size, placed, duration, live, fav, best`. `live` (`library.LIVE`) = a photo with a twin clip
  that is still on the drive. `library.KINDS` is the Type filter (`photo`, `video`, `live`).
- **Playing**: `GET /video/<id>` (a row of kind video) and `GET /clip/<photo id>` (its twin clip,
  `library.clip_row`) send the file itself with `Accept-Ranges` and single `Range` requests
  (206, 416), so the player can seek without the whole file. `.mov` is sent as `video/mp4`,
  which is what makes Chromium try it. Python never decodes video.
- **What plays** depends on the window (Edge/Chrome): H.264 always; HEVC (the iPhone default)
  only with Microsoft's HEVC Video Extensions or hardware support; AVI/WMV not. On `error` the
  viewer asks for one byte of the file: 404 -> "check the drive", otherwise "Windows cannot play
  this" with **Open in the Windows player** (`POST /api/open {id, clip}` -> `App.opener`, which is
  `os.startfile`; the path comes from the catalog through `thumbs.source_path`, never from the
  request). Tests replace `app.opener`.
- **Video thumbnails without ffmpeg**: `/thumb/<video id>` is 404 until a picture exists. The tile
  then asks `Frames` (library.js) to load the video unseen, seek to a third (1 s at most), draw
  the frame on a canvas (320 px short side) and `POST /api/thumbs/frame {id, jpeg: base64}`
  (body limit 600 KB). `thumbs.save_frame` decodes it with Pillow, accepts only a JPEG of a sane
  size for a row of kind video, and writes `<id>-<mtime>-<size>.v.jpg` (not counted by
  `ready_count`). One video at a time; failures are remembered per file version in
  `localStorage["photoatlas-no-frame"]` so they are not retried on every scroll.
- A 404 for a video tile's picture is therefore normal and shows in the browser console.
- Live Photo: **Play Live Photo** plays the clip in place of the photo and returns to the photo
  when it ends; a second press stops it.

### Favourites and Best photos (phase 9a)

- Two independent marks on a shown tile: `files.fav` (heart) and `files.best` (star). They live in
  the catalog only; no file is touched. `library.set_marks(con, id, fav, best)` changes only what
  is passed as a real `bool` and refuses anything that is not a shown tile (a twin, a missing
  file, an unknown id). A rename found by the scan keeps the row, so it keeps the marks.
- Both are part of `library.ITEM` (`fav`, `best`), so the Library, Map and Trips tiles show the
  badges through `Lib.tile`. Filter: `mark=fav|best` (`library.MARKS`); search words
  `favourite(s)`, `favorite(s)`, `preferiti`, `best`, `migliori` (`MARK_WORDS`).
  `months()["marks"]` gives the totals of the whole library for the Show list.
- Viewer: `#v-fav` / `#v-best` (keys `F`, `B`) -> `POST /api/library/mark`; the page updates the
  item, every tile with that `data-id` and the counts, and reloads the Library on closing the
  viewer when a list of marked photos is showing (`state.stale`).
- **iPhone hearts, best effort.** The heart is not in the photo file. After the copy stage of an
  iPhone import, `importer._hearts` asks the source for `favourites(workdir)`:
  `PhoneSource.favourites` pulls `/PhotoData/Photos.sqlite` (with `-wal` and `-shm`, both or
  neither) into a `pa-phone-*` temporary folder in the data folder, `iphone.read_hearts` reads
  `ZFAVORITE = 1` rows of `ZASSET` (older iOS: `ZGENERICASSET`) as `/dcim/<folder>/<name>`, and
  the temporary folder is removed. Apple does not document that database: a missing file, table
  or column means "not known" (`hearts: None` in the run's result), never a failed import.
- A source file's heart is taken over **once**: `import_seen.heart = 1` marks it, so a heart the
  user removes in the app does not come back at the next import, while a heart given on the phone
  later (to a file imported earlier) still arrives. A duplicate's heart goes to the file the
  archive already had. Nothing is ever written to the phone, and app marks are not sent back.
- Marks reach the drive with the catalog copy (`<archive>\_photoatlas\`), written by scans,
  imports and mirror copies; marking alone does not write it.

### Delete and Select (phase 9b)

- **One way in.** `POST /api/delete/plan {ids}` gives what would go (each shown tile, with its
  twins and its edit file), whether the drive has a Recycle Bin, and a `token` (a hash of exactly
  that file list). `POST /api/delete {ids, token}` deletes only if the list is still the same
  (`remove.Changed` -> 409), so the server never deletes something the pop-up did not show. The
  page's only caller is `Del.ask()` in `library.js` (the `#deldlg` dialog; Cancel has the focus).
- **What goes with a photo** (`remove._groups`): rows with `twin_of = id` (RAW, Live Photo clip),
  and `sidecar` rows of the same folder and stem unless another shown tile of that stem stays.
  The attached files go first and the photo last. At most `MAX_AT_ONCE` (500) photos per request.
- **How final** (`remove.discard`): `has_bin()` is true for a `DRIVE_FIXED` drive (built-in and
  USB hard drives); then `SHFileOperationW` with `FOF_ALLOWUNDO` (no Windows prompt, but
  `FOF_WANTNUKEWARNING`, so Windows itself asks if it would destroy the file). Otherwise
  `os.remove`, and the pop-up says in red that it cannot be undone. A file that is still there
  afterwards counts as failed. `App.discard` / `App.has_bin` are the hooks; **tests always replace
  them**, so no test puts anything in the Recycle Bin.
- **The catalog**: the row stays, with `files.missing = 2` (deleted by the user; `1` = vanished),
  so Home's "missing" count ignores it and the scan leaves it alone. Each file gets a row in
  `deleted` (name, size, sha256, when, `how` bin/gone, `why`, `lead`). A file put back from the
  Recycle Bin is found by the next scan under its old row (marks included).
- **Second drive** (`remove.sweep`, first step of `mirror.run_copy`, stage `tidy`): for each
  `deleted` row with `mirror IS NULL`: back on the archive with that size -> `restored`; not on
  the mirror -> `absent`; another size on the mirror -> `kept` (reported); else removed through
  the same `discard` -> `removed`. A failure stays `NULL` and is tried at the next copy. Paths
  are checked to be inside the two folders. `counts["removed"]` / `mirror_runs.removed`.
  Deleting does not bump `generation`: the verdict is not changed by a Delete.
- **Not imported again**: the importer checks `remove.was_deleted(sha)` after `_known()`; such a
  file is recorded in `import_seen` with result `deleted` and counted as `deleted` in the run.
- **One drive job at a time**: `App.deleting` is part of `drive_job()` and `busy`; Delete is
  refused (409) while a scan, import, copy or check runs, and when the archive is not connected.
- **Select** (Library only): `state.select`, `state.picked` (id -> item). A click toggles, a
  Shift-click picks from the last click to this one within a month. The bar marks
  (`POST /api/library/mark {ids, fav|best}`: put, or take away when every one has it) or deletes.
  A reload for another filter clears the selection; `reload(true)` keeps the scroll position.
- In the viewer a deleted photo is flagged `gone` and passed over by `step()`; its tiles are
  removed from the page, and the Library reloads when the viewer closes (`state.stale`).
  The thumbnails of a deleted photo are dropped (`thumbs.forget`).

### Duplicates (phase 9c)

- **`duplicates.py` only reads.** The page shows groups, the user chooses, and the deleting is
  `remove.py` with a `keep` mapping. Nothing is ever deleted because it "is a duplicate".
- **The search** (`duplicates.find`, run by `DupJob`; a drive job like scan / import / copy, so
  they 409 each other and Delete is refused while it runs). Stage `copies`: sha256 of every
  shown tile that shares its **size** with another tile and has no sha256 yet (stored in
  `files.sha256`). Stage `looks`: for every shown photo with a readable picture and
  `look IS NULL`, `look_of()` of its thumbnail (made if missing) into `files.look`; `''` = no
  picture to compare. Commits every 2 s; a stopped search carries on. The scan resets `sha256`
  and `look` of a changed file. `meta.dups_looked` = when a search last ran to the end.
- **The look** (38 hex digits): 64 bits "brighter than the spot to its right" on a 9 x 8 grey
  copy, 64 bits "brighter than the spot below" on 8 x 9, then the average colour (RGB). Two
  photos are `alike` when each half differs in at most `NEAR` (4) bits and each colour channel
  by at most `TINT` (12). A half with fewer than `PLAIN` (8) bits set or unset is too plain to
  compare. Videos have no look.
- **Exact copies** (`exact`): shown tiles sharing a sha256. `_best` proposes the keeper: has
  twins, conforms and in its month folder, no `_N` counter, shortest name, lowest id. The page
  may send another keeper ("Keep this one"); that choice lives in the page only.
- **Look-alikes** (`similar`): a group is one photo (biggest file first) and the photos alike
  to **it**, found through 5 bands of the first half (two halves within 4 bits share a band).
  Not connected components: chaining "A like B, B like C" put a hundred similar pictures in one
  group. Exact copies count once in a group (their `_best`). A group the user called "different
  photos" is stored in `not_dups` under its sorted ids and not shown again. Never a proposal.
  At most `MAX_GROUPS` (200) groups of each kind are sent; `total` says how many there are.
- **Deleting with `keep`** (`{id to delete: id kept}`; JSON keys are text): `remove._groups`
  drops any photo whose kept photo is not a shown tile or is itself in the request, so the last
  photo of a group cannot go; the token covers the pairs; `run` also needs the kept file on the
  drive. `deleted.why = 'duplicate'`, `deleted.kept` = the kept id (also on attached files);
  `fav` / `best` move to the kept photo (`MAX`). Without `keep` nothing changes for Delete.
- **Second drive**: `sweep` removes a duplicate's copy only when `_kept_there` finds the kept
  photo on the mirror with its size (`None` = wait, tried again; kept photo vanished from the
  archive = left there, state `kept`, with a problem line; kept photo deleted by the user later
  = an ordinary deletion). `run_copy` sweeps a second time after the copy (`copies=True`), so
  one "Back up now" brings the kept photo and removes the duplicate.
- `/api/duplicates` sends only the job's progress while a search runs (the lists are worked out
  from the whole catalog on each call).
- The page (`duplicates.js`): the look-alike ticks and "Keep this one" are page state; every
  delete is `Lib.del(ids, null, keep)`, the same `#deldlg` pop-up ("Delete this duplicate?",
  "You keep: ..."). It reloads when the viewer closes.

### Export for phone (phase 9d)

- **What is copied** (`export.files`): the shown tiles of a mark (`mark=fav|best`, every one,
  no limit; a valid mark wins over ids) or of a list of ids (at most `MAX_AT_ONCE`, 500). With
  `attached`, also the rows with `twin_of = lead` that are on the drive (RAW, Live Photo
  clip); off by default. Sidecars (`.AAE`) are never exported. `plan` gives `photos`, `files`,
  `bytes` and touches nothing.
- **The original file, byte for byte** (`_copy`): read from the archive (the path comes from the
  catalog through `thumbs.source_path`), written as `name.pa-part`, size checked, the catalog's
  modified date set (whole seconds), then renamed. No Pillow, no metadata written: a place is
  **not** added to the copy (the owner allowed it only if nothing is re-encoded; not built).
- **Nothing in the folder is replaced** (`_target`): a file with the name, the size and the date
  within 2 s is "already there" and skipped; any other file with the name makes the copy
  `stem (2).ext`, `(3)` ... `_copy` refuses an existing name again just before the rename.
  The only thing removed is the export's own `.pa-part` after a failure or Stop.
- **The folder** (`export.folder`): absolute; not the same as, inside or around the archive, the
  mirror or the data folder; not a file; it exists, or its parent does (then `run` makes that
  one new folder, and only when there is something to copy). The last folder used is kept in
  `settings.json` (`export`); `save_settings` carries it over like `homes`.
- **The run**: a drive job (`App.exports`, part of `drive_job()` and `busy`), so it 409s scans,
  imports, copies, checks, the duplicate search and Delete, and they 409 it. A file that cannot
  be read is counted (`failed_n`, 20 names at most) and the rest goes on; `GIVE_UP_AFTER` (5)
  failures in a row stop it; less than the file's size + 50 MB free stops it. The catalog is
  only read, and `generation` is not touched.
- **The page** (`Exp` in `library.js`, dialog `#exdlg`): opened by `#lib-export` (Library bar)
  and `#sel-export` (Select bar); radios for the selected photos, all Favourites, all Best
  photos (counts from `months().marks`); the sum line comes from `/api/export/plan`; progress
  is polled every 700 ms. There is deliberately **no "open the folder" button**: the app starts
  no program but the video player.

### Sort by size and the slideshow (phase 9e)

- **Biggest files first** (`sort=size` on `/api/library/months` and `/items`; the Library's
  Sort list, `state.sort`). The timeline keeps its machinery (sections with a known tile count,
  filled only near the screen): instead of months the server gives **steps** of `library.PAGE`
  (200) tiles. A step's `month` is its number as text (`"0"`, `"1"`, ...), with `n`, `big` and
  `small` (the weights of its first and last tile); the reply also has `bytes` (all of them).
  `items(month=<step>, sort="size")` gives that step's tiles, each with `weight`.
- **Weight** (`library.WEIGHT`) = the file's size plus its twins on the drive (RAW, Live Photo
  clip): what a Delete of that tile would free (edit files are not counted). `size` in the
  item stays the file's own size (it is part of the thumbnail's address). Order: weight
  descending, then id; the window function in `months` and the `LIMIT / OFFSET` in `items` use
  the same order. All filters and the search apply. Any other `sort` value is the month view.
- The page: a section is headed "big to small" (`stepName`), the side list shows each step's
  biggest size under "Biggest first", the count line adds the total size, a tile gets a size
  badge (`.sz`, only when the item has `weight`) and the viewer's date line the size.
  `state.sorted` says what the list on screen is (from the reply, not from the control).
  Select, Shift-click (within a step), Delete, Export and the viewer's step past the end of a
  section work as in the month view.
- **Slideshow** (page only, `Viewer` in `library.js`; no route, nothing written): `#v-play`
  or `S` -> `startShow`: class `show` on `#viewer` (header, arrows and Details panel hidden),
  `requestFullscreen` and a screen wake lock when the window grants them (both best effort),
  a tip line `#v-tip`. It runs over the viewer's own list in its order, from the open photo,
  through `step(1)` (so it carries on into the next month / step, and passes deleted photos).
  A photo's clock (`wait(pace())`) starts when the full picture has loaded; a video plays to
  its `ended`; a Live Photo is shown as a photo; a file with no picture or a video Windows
  cannot play is passed after 1.5 / 2.5 s; a picture or video that cannot be opened at all
  (drive away) ends the show. After the last photo it ends. `#v-pace` (3, 5, 10, 20 s) is
  kept in `localStorage["photoatlas-pace"]`.
- Keys while it runs: Space pause / carry on, arrows step, `F` / `B` mark, Esc / Enter /
  Delete / `S` / `I` only end it (so Delete never acts from inside a slideshow). A click on
  the stage ends it. Esc in real full screen is taken by the window: `fullscreenchange` ends
  the show, and an Esc within 400 ms of that does not also close the viewer (`v.ended`).

### Android phone over the cable, and the two tabs (phase 10)

- **Why not a folder import**: an Android phone (and most cameras on a cable) is a Windows
  "portable device" (MTP): it is listed under This PC but has no drive letter and no file path,
  so Python cannot open its files. Windows' shell can. `portable.py` therefore keeps one
  PowerShell process going for the length of an import (`Helper`), running `portable.ps1`,
  which uses the `Shell.Application` COM object. No package is installed for it.
- **Starting the helper**: `powershell -NoProfile -NonInteractive -Command "& ([scriptblock]::
  Create([IO.File]::ReadAllText($env:PA_PORTABLE_SCRIPT)))"`, no window (`CREATE_NO_WINDOW`).
  The script is read as text, so the execution policy for script files does not apply and
  nothing is changed in Windows. Commands and answers are one JSON object per line (answers in
  ASCII, other characters as `\uXXXX`): `devices`, `list {d}` (one `{f: [n, path, name, size,
  modified]}` line per file, then `{ok, count}`), `fetch {n, to, size, wait}`, `quit`. A
  reader thread feeds a queue; no word for `QUIET` (300 s) while listing, or past a file's
  allowance, is "the helper hangs" (`OSError`). The helper is given numbers, never a path from
  the device or from a request, except `to`: a folder the app has just made.
- **Devices** (`Find-Devices`): the items of This PC (`Namespace(17)`) that are folders, are
  not part of the file system and whose path holds `\\?\`; Apple devices (`vid_05ac`, a name
  with iPhone / iPad) are left out, because an iPhone shows there too and would give converted
  pictures. `PA_PORTABLE_ROOT` puts a plain folder in the place of This PC; only the tests
  set it (`Helper(root=...)`), and `Helper` removes it from the environment otherwise.
- **What is read**: every storage of the device (its memory, a memory card) that has a `DCIM`
  folder, everything below it; names that start with a dot are skipped (`.thumbnails`,
  `.trashed-*` = the phone's bin). The name comes from `System.FileName` (the shell's `Name`
  can lack the extension), the size from `System.Size` (-1 = not told), the date from
  `ModifyDate`, formatted as local time.
- **`PortableSource`** (`kind` = `fallback` = `android`): `check()` starts the helper and wants
  **exactly one** device with photos; then `origin` is the device's name (the importer writes
  it into the run's row after `check`). Several -> `ImportProblem` naming them; a device with
  no storage -> "Unlock the phone and choose File transfer"; storage but no `DCIM` -> "no
  camera folder"; none -> `NoDevice` (an `ImportProblem`). Key: `android|<device name>|
  <storage>/DCIM/...|<size or ?>|<modified text>`. The device's serial number is not read.
- **Fetching** (`fetch`): Windows copies the file (`CopyHere`, flags 4 + 16 + 512 + 1024: no
  progress window, yes to all, no questions, no error window) into an empty folder of its own,
  `<archive>\_incoming\pa-mtp-<pid>-<n>`; the helper waits until the file has its size (or
  stops growing, when the size was not told) and can be opened alone; `portable.py` then moves
  it to the importer's `pa-*` name, sets the modified date and removes the folder. From there
  on it is an ordinary import (size check, sha256, duplicates, names). `_clear_incoming` also
  removes left-over `pa-mtp-*` folders. `importer.run` closes the source in its outer
  `finally` too, so the helper ends even when a run stops before `open()`.
- **Back up now**: the step `android` is in the chain only when `App.android_ready()`
  (Windows with PowerShell) **and** `App.android_used()` (an `imports` row with source
  `android`), so a PC that never saw an Android phone does not start PowerShell at every
  backup. In the chain `check()` runs first: `NoDevice` skips the step with nothing recorded;
  any other problem is recorded as a failed run (verdict `phone`).
- **Verdict and reminder**: `health.facts()` keeps its keys `iphone` / `iphone_unfinished`, but
  they now mean "the most recent complete backup of a phone" and "a kind of phone whose latest
  run did not finish"; the sentences name the phone from the row's `source` (`_phone`).
  With both kinds used, each one's latest run must be complete for `safe`.
- **Not done for Android**: favourites (they are not in the files, and there is no database
  to pull), photos outside `DCIM` (chat apps, downloads, screenshots on some phones).
- Hooks for the tests: `App.android` (the source class) and `App.android_ready`. Tests use
  `FakeHelper` (same `ask` / `close` as `Helper`) on a temporary folder; two tests
  (`RealHelper`) run the real PowerShell helper on such a folder. **No test, and nothing in
  development, looks at the PC's real devices**: do not press "Back up the Android phone" in
  the preview without saying so.
- A folder standing in for the phone showed that Windows' shell gives a summer date by
  today's clock rule (one hour off in winter, and the other way round). Whether a real phone's
  dates shift like that is not known; if they do, the keys change twice a year and every photo
  is fetched once more, then recognised by its sha256 (nothing is imported twice).
- **Favourites and Best photos tabs**: nav tabs `data-tab="fav"` / `"best"` show the Library
  page with the mark fixed (`Lib.open(view)`, `state.view`; the Show list is hidden). Nothing
  new on the server: it is `mark=fav|best`. `Lib.open("")` is the Library as before.

### Catalog (`<data>/catalog.sqlite`)

- `files`: one row per file under the archive. `relpath` (forward slashes, unique, case-insensitive),
  `kind` (photo/video/sidecar/doc/track/other), `size`, `mtime`, `sha256` (empty until phase 3),
  `conforms`, `in_month`, `source`, `label`, `taken`/`header`/`make`/`model` (read from the file),
  `date` + `date_basis` (what the app uses: `2019-11-12T14:30:05`, `2019-11-12` or `2019-11`),
  `lat`/`lon`/`loc_basis` (`gps` = from the file), `meta_state` (0 unread, 1 read, 2 unreadable), `missing`,
  `twin_of` (id of the lead photo for a RAW or Live Photo clip; index `files_twin`), `verified`
  (when the deep check last found both copies identical), `duration` (videos, seconds),
  `fav` and `best` (the user's heart and star, 0 / 1), `look` (what the picture looks like, for
  look-alikes: NULL not worked out, `''` nothing to compare).
- `places`: one row per looked-up label (see Map and Places).
- `imports`: one row per import run (source, origin, counts, status, message). `import_seen`: every
  source file dealt with (`key` = `iphone|/DCIM/...|size|mtime` or `folder|path|size|mtime`,
  archive `relpath`, `sha256`, `result` new/duplicate, `heart` = 1 once its iPhone heart was taken over).
- `mirror_runs`: one row per copy or deep check (`kind`, status, `generation`, copied, bytes, failed,
  checked, missing, different, extra, message, `problems` as a JSON list of at most 50 lines).
- `trips`: the user's notes about trips (see Search and Trips); the trips themselves are not stored.
- `deleted`: one row per file the user deleted in the app (see Delete and Select); never cleared.
  `why` = delete / duplicate, `kept` = for a duplicate, the id of the photo kept in its place.
- `not_dups`: look-alike groups the user said are different photos (`key` = the sorted ids).
- Schema version 10; `connect()` migrates (adds missing columns by `PRAGMA table_info`).
- `scans`: one row per scan with its counts. `meta`: schema version, archive path, metadata reader,
  `generation`.
- Rows are never deleted. A vanished file is `missing = 1`, a file the user deleted in the app is
  `missing = 2`; a file that reappears is revived.
- A file that vanished and one that appeared with the same size, mtime and type (one of each)
  is treated as a move/rename and keeps its row, so a RENAME by the organiser does not lose data.
- Skipped by the scan: `_incoming`, `_photoatlas`, `$RECYCLE.BIN`, `System Volume Information`,
  dot-folders, `_manifest.sqlite*`, `_locations.csv`.

### HTTP API (127.0.0.1 only)

| Method and path | Purpose |
|---|---|
| `GET /` | the page |
| `GET /api/ping` | `{app, version}`; also the page's sign of life |
| `GET /api/status` | drives, library summary, scan progress, `health` (verdict + checks), `version`, `data` (the data folder) |
| `GET /api/settings`, `POST /api/settings` | read / validate and save; the reply's `warning` says why the reminder could not be switched |
| `GET /api/browse?path=` | folder chooser (drives when empty) |
| `POST /api/scan/start`, `POST /api/scan/cancel` | background scan |
| `GET /api/library/months?place&source&q&kind&mark&sort` | months with counts, device list, total, `marks` (`{fav, best}` of the whole library); `q` = the search box, `kind` = photo / video / live, `mark` = fav / best. `sort=size`: steps instead of months (`month` = the step's number, `n`, `big`, `small`) and `bytes` |
| `GET /api/library/items?month&place&source&q&kind&mark&sort` | tiles of one month (`month=` empty for undated). `sort=size`: the tiles of step `month`, each with `weight` |
| `POST /api/library/mark` | `{id, fav, best}` (booleans, either or both) -> `{ok, fav, best}`; 404 when the id is not a shown tile. `{ids: [...], fav, best}` -> `{ok, changed}` |
| `POST /api/delete/plan` | `{ids}` -> `items` (`id, name, kind, size, attached`), `files`, `bytes`, `token`, `connected`, `bin`, `mirror`; 404 when none is a shown tile. Deletes nothing |
| `POST /api/delete` | `{ids, token}` -> `{ok, deleted, files, bytes, bin, failed, ids}`; 409 when the list changed, the drive is away or a drive job runs. Both delete routes take `keep` (`{id: id kept}`, from the Duplicates page); the plan's items then carry `keep: {id, name}` |
| `GET /api/duplicates` | `job` (state, stage copies / looks, done, total), `connected`, `bin`, `max`; and, when no search runs, `exact` (`groups` of members with `keep`, `total`, `extra`, `bytes`), `similar` (`groups`, `total`), `waiting` (`copies`, `looks`), `looked`, `pictures`. A member is the Library's item plus `folder` and `twins` |
| `POST /api/duplicates/start`, `/api/duplicates/cancel` | the search; 409 when the drive is away or another drive job runs |
| `POST /api/duplicates/skip` | `{ids}`: these look-alikes are different photos (400 when not a list of at least two ids) |
| `GET /api/export` | `job` (state, done, total, bytes_done, bytes_total, message, `result`), `folder` (the last one used), `connected`, `max` |
| `POST /api/export/plan` | `{ids}` or `{mark}`, `attached` -> `{ok, photos, files, bytes}`. Copies nothing |
| `POST /api/export/start`, `/api/export/cancel` | `{ids` or `mark, attached, folder}` -> `{ok, folder}`; 400 with the reason for a refused folder or nothing to export; 409 when the drive is away or another drive job runs |
| `GET /api/trips` | `homes`, `trips` (newest first: start, end, days, n, title, places, cover, hidden, long), `suggestion`, `away_km` |
| `GET /api/trips/trip?start=` | one trip: `trip`, `items`, `gps`, `places` (404 when that day starts no trip) |
| `POST /api/trips/homes`, `/api/trips/rename`, `/api/trips/hide` | `{homes: [...]}`; `{start, title}` (empty = automatic); `{start, hidden}` |
| `GET /api/library/item?id` | details for the viewer panel, including twins |
| `GET /thumb/<id>`, `GET /photo/<id>` | thumbnail; full-size picture (404 when there is none) |
| `GET /video/<id>`, `GET /clip/<photo id>` | a video; the clip of a Live Photo. Whole or by `Range` (206; 416 past the end; 404 when it is not a video or not on the drive) |
| `POST /api/thumbs/frame` | `{id, jpeg}`: the page's picture of a video, kept as its thumbnail (400 when refused) |
| `POST /api/open` | `{id, clip}`: open that video in the Windows program for it (404 not found, 501 not Windows, 500 no program) |
| `GET /api/thumbs`, `POST /api/thumbs/start`, `POST /api/thumbs/cancel` | thumbnail counts and job |
| `GET /static/<name>` | page scripts and Leaflet files (fixed `STATIC` list, no directory serving) |
| `GET /api/backup` | `verdict`, `checks`, drives, `iphone_ready`, `android_ready` (Windows with PowerShell), `android_used` (an Android import was run before), `job` (import), `mirror_job`, `chain`, `runs`, `mirror_runs`, last complete iPhone backup, `deleted` (`waiting` = still on the second drive, `list` = the latest 100) |
| `POST /api/import/start`, `POST /api/import/cancel` | `{source: "iphone"}`, `{source: "android"}` or `{source: "folder", path}`; 400 with the reason when refused (for Android: no phone found, several, locked, not Windows) |
| `POST /api/mirror/start` | `{kind: "copy"}` or `{kind: "deep"}`; 409 when no second drive or another drive job runs |
| `POST /api/backup/start` | "Back up now": replies `{steps: ["iphone", "android", "mirror"]}` (those that apply); 409 when none does |
| `POST /api/backup/cancel`, `POST /api/mirror/cancel` | stop the chain, the import and the copy or check |
| `GET /api/places` | labels with counts, state, position, lookup job progress |
| `POST /api/places/lookup/start`, `POST /api/places/lookup/cancel` | background lookup of labels not yet looked up |
| `GET /api/places/search?q=` | search for the chooser dialog (502 when the service cannot be reached) |
| `POST /api/places/set`, `POST /api/places/skip` | `{label, lat, lon, name}`; `{label, skip}` |
| `GET /api/map/points` | `gps` rows `[id, lat, lon, mtime, size]`, `places` bubbles, `total`, `without` |
| `POST /api/map/items`, `GET /api/map/place?label=` | viewer items for a list of ids (500 at most); for a bubble |
| `GET /api/map/position?id=` | where a photo is: `{lat, lon, approx}` or null |

Every request must carry this app's own `Host`; POSTs also need a matching `Origin` and a JSON
body. Phase 4 needs the phone to reach `/api/pending` and `/out/<name>` over the LAN: open only
those routes, never the rest.

## Invariants - do not break

- Never touch the iPhone, and only read an Android phone or a camera (the helper script has no
  delete, move or rename). Never modify a photo on the archive or the mirror. The scan only reads.
  The app writes three things on the archive: new files from an import (never over an existing
  name), its own temporary files in `<archive>\_incoming\`, and `<archive>\_photoatlas\`.
  On the mirror it writes files the mirror lacks (through `*.pa-part`) and `<mirror>\_photoatlas\`.
- **A file is deleted only in `remove.py`, and only when the user asked for exactly that file**:
  the list shown in the pop-up is the list deleted (the token), the Recycle Bin is used where the
  drive has one and the pop-up says so when it has none, every deletion is recorded, and the last
  word is a deliberate click (Cancel has the focus). No other code may remove a file on either
  drive, and nothing is deleted as a side effect of a scan, an import or a copy.
- **A duplicate goes only while a photo of its group stays**: the request names the kept photo,
  which must be a tile of the Library, on the drive, and not deleted in the same request. The
  app pre-selects a keeper only for exact copies (identical bytes), never for look-alikes.
  The search for duplicates deletes nothing.
- **An export only adds copies, and only in the folder the user named.** It reads the archive,
  copies the original bytes (no conversion, no resizing, nothing written into the file), never
  replaces or removes a file that was in that folder, and the folder is never part of the
  archive, the mirror or the data folder. `export.py` is the only code that writes photos
  outside the two drives.
- Any future rename/move: preview first, log every change, undo must work.
- The mirror never has a file replaced, whatever the archive says (no `robocopy /MIR`, and no
  plain `robocopy /E` either, which overwrites). The only files removed there are the copies of
  files the user deleted in the app, and only when the copy has the deleted file's size and the
  file is not back on the archive; a duplicate's copy only once the kept photo is on the mirror
  too. A file deleted on the archive outside the app stays there.
- "Safe to clear Google Photos" only after a copy whose check found nothing missing, different or
  failed, with nothing added since, and a complete phone import (iPhone or Android; the latest
  run of each kind that was ever backed up).
- The reminder is opt-in, one per-user scheduled task, removed when switched off. Nothing else is
  installed into Windows.
- Photos, file names and coordinates never leave the PC. Map tiles and place-name lookups are the
  only network use, and only the place name is sent. Ask before adding any other call.
- The only program the app ever starts **on a file of the user's** is the Windows player for
  one video the user asked to open (`os.startfile` on a path taken from the catalog and checked
  to be inside the archive). For its own work it starts Windows PowerShell, and nothing else:
  the Desktop shortcut, the opt-in reminder task, and the helper that reads an Android phone
  (the app's own script, no window, ended with the import; no text from a request or from the
  device is ever run as a command).
- Nothing personal in the repository: the data folder is outside the code, `data/` and `_dev/`
  are git-ignored, and this file, the README, the tests and the Help use made-up names only.
- No real photos in the project folder or the repository. Use
  `python tests/sample_archive.py _dev/Photos --big --trips --videos --dups` for test data.
- Runnable by double-click with only `pip install -r requirements.txt`; no services, Docker or build steps.

## Verification status

Tested on the development machine (Windows 11, Python 3.14, Pillow 13 and pillow-heif 1.9 present,
exifread and pymobiledevice3 absent), always on synthetic archives:
207 unit tests (`tests/test_*.py`); the Home, Settings and
Library pages in a browser against a ~300-file synthetic archive (scan, chart, folder chooser,
validation, month jump, filters, viewer with JPG / sideways JPG / synthetic HEIC / RAW-only /
cross-month steps, details panel, zoom, the thumbnail job); shortcut creation into a test folder;
a second start detecting the running app. Map and Places in a browser on the same archive: OSM
tiles, clusters, thumbnail pins, a live Nominatim lookup of 6 town names (6 found), bubbles,
pin and bubble -> viewer, "Show on map", the chooser (search, click on the map, save),
"Not a place" / "It is a place", the filters; no console errors. Backup tab in a browser: a folder
import of a synthetic camera roll (`_dev/make_card.py`: 45 new, 3 duplicates, 1 ignored), progress,
result text, a second run with nothing new, refused starts (no folder, folder inside the archive),
the folder chooser, earlier runs, the new photos in the Library. The iPhone path is unit-tested
against a stand-in with the same functions as `AfcService` (`FakePhone` in `test_phase3.py`).
Second drive in a browser, with `_dev/Mirror2` as the mirror of `_dev/Foto2` (both synthetic): Back up
now (361 files copied, "Both drives hold the same files"), Compare byte for byte (all identical), one
mirror file changed by hand -> red "Problem" with the file listed and nothing replaced, a folder
import -> amber "New photos are not on the second drive yet" -> Back up now -> green; the Home Backup
card; the reminder fields in Settings (switch left off). The reminder is unit-tested with stand-ins for
PowerShell and the message box; **no scheduled task was ever created on this machine**.
Search and Trips in a browser on `_dev/Foto2` plus `build_trips`: the "Where is home?" card with its
suggestion, a home set by clicking the chooser map, the Home dialog (remove; also from Settings), the
cards, one trip (map zoomed to the away points, days, a tile -> viewer), Rename, Hide / Show hidden,
"I lived here" on a long trip; the search box with places, dates, devices, file-name parts and the
nothing-found text; no console errors. The place *search* inside the chooser could not be reached
from this network on the day (502, handled); it was last seen working in the 2b check.
Videos and Live Photos in a browser on `_dev/Foto2` plus `build_videos` (the synthetic H.264 files
play in Chromium): tiles with play mark, length and LIVE mark; the frame grab giving two video tiles
their pictures and the unplayable `.avi` staying a "Video" tile; playback and a seek to 0:40 of a
65 s video; Details with Length, GPS and camera read from the video; Play Live Photo and the return
to the photo; the "Windows cannot play this video" text with its button; the Type filter (388 photos
+ 23 videos = 411, 6 Live Photos); the video's pin on the Map; a Trips page built from `Lib.tile`.
The button **Open in the Windows player** was not pressed in the browser (unit-tested with a stand-in
opener). The Help page and the data-folder line in Settings and Help, in a browser.
Favourites and Best photos in a browser on `_dev/Foto2` (an existing catalog upgraded to version 8 on
start): the heart button and the `B` key in the viewer, the badges on the tile, the counts in the Show
list, the Favourites and Best photos filters, a star taken away while the Best photos list is showing
(the list reloads to its "No Best photos yet" text), the search word `favourites`, and the marks in the
Map's and a trip's items. The iPhone's hearts are unit-tested with the stand-in phone and a hand-made
database (`test_phase9a.py`); the Backup page's sentence about them was not seen in a browser.
Delete and Select in a browser on `_dev/Foto2` with `_dev/Mirror2`: Select (click, Shift-click, the
count, Best photo for three at once, Done), the pop-up for three photos and for one (texts, Cancel
with the focus, Esc not closing the viewer behind it), Cancel deleting nothing, then **one real
Delete of a synthetic JPG**: it was in the Windows Recycle Bin (the development folder is on a
built-in drive), the viewer moved to the next photo, the Library counted one less, the Backup page
showed "1 file that you deleted is still on the second drive" and the list; "Copy to the second
drive" then removed the mirror's copy (also to the Recycle Bin) and said so. No console errors.
Not seen in a browser: the red "removed for good" text (no drive without a bin here), Delete of a
playing video, a failed delete.
Duplicates in a browser on `_dev/Foto2` plus `build_duplicates`, with `_dev/Mirror2`: the search
with its progress (16 files fingerprinted, 395 photos looked at), exact copies (the made-up
copies, and the sample archive's own identical stub files), "Keep this one", the pop-up for one
group ("Delete this duplicate?", "You keep: ...", Cancel with the focus), **one real delete of a
synthetic copy** (Recycle Bin; its heart moved to the kept photo; the Backup list says "a
duplicate of ..."), "Copy to the second drive" removing the mirror's copy with the kept photo
there; look-alikes (the two made-up pairs found; a tick, the refusal to tick the last photo, the
viewer from a tile, "These are different photos"). The first run chained the sample archive's
plain pictures into groups of over 100, which led to the "alike to the first photo" grouping.
Not seen in a browser: "Delete all extra copies", a look-alike delete carried through, Stop.
Export for phone in a browser on `_dev/Foto2`, into `_dev/ToPhone` (a folder on the built-in
drive): the dialog from the Library bar with "All Favourites (2)" chosen and its sum line, the
refusals (no folder, a folder inside the archive), the export of the 2 Favourites, a second
export ("Nothing new was copied ... 2 were already there"), the Best photos sum, from Select
two photos (one a Live Photo) with the RAW / clip box ticked (3 files), the folder chooser on
top of the dialog, the remembered folder. On disk the five copies have the sha256 of their
originals and the same modified date (to the second), and no `.pa-part` was left.
Not seen in a browser: the progress line and Stop (the made-up files copy at once), a failed
file, a full drive, a name clash giving `name (2).jpg` (unit-tested).
Sort by size and the slideshow in a browser on `_dev/Foto2`: "Biggest files first" (418 items
in steps of 200, the headings and the side list by size, the size badge on the tiles, the total
in the count line, with Type: Photos, the size in the viewer's date line), back to "Newest
first"; the slideshow from the button and from `S` at 3 s (two photos passed by themselves,
Space held it and carried on, the left arrow, Esc ending it with the viewer still open and a
second Esc closing it, the remembered seconds), a 3-second video played to its end and the
show ending by itself after the last item, a click ending it; the tip line; no console errors.
The Browser pane did not grant full screen (the show ran in the pane as it was).
Not seen in a browser: full screen and the wake lock, a video that cannot be played inside a
slideshow, a slideshow across months, the slideshow from a trip or the Map (same viewer).
Android over the cable: unit tests with a stand-in helper, and **the real PowerShell helper
against a made-up folder** in the place of This PC (`_dev/FakePC`, and the temporary folder of
two tests): the device found, the files under `DCIM` listed with name (accents included), size
and date, the hidden and non-camera folders passed over, each file copied byte for byte with
its date, a whole import through it, and the helper ended afterwards. In a browser: the card
"From an Android phone" on the Backup page with its texts, the Help topic, and the two tabs
(Favourites with its 2 photos, Best photos with its 2, the Show list hidden there and back in
the Library). **The button "Back up the Android phone" was not pressed** (it would list the
development laptop's own devices), so the messages for no phone / several / locked were seen
only in unit tests. The real "This PC" was never read.

Testing note: the Browser pane does not render frames unless a screenshot is taken, so
`IntersectionObserver` and `requestAnimationFrame` only fire after `preview_screenshot`, and
`preview_click` does nothing; drive the page with `preview_eval` and `element.click()`.

**Not yet tested:**
- The `exifread` path in `metadata.py` (copied from the older organiser tool, which read a real
  drive correctly, but not run here because the package is not installed on the development machine).
- The real launch chain: `Setup.bat`, the Desktop shortcut, `pythonw`, the Edge app window
  and the automatic stop about 2.5 minutes after the window is closed.
- A scan of a real archive of tens of thousands of files (speed over USB, odd files, long paths).
- **The default data folder on a real PC** (`%LOCALAPPDATA%\PhotoAtlas`): unit-tested with a
  stand-in for `LOCALAPPDATA`; every run here used `--data`.
- **Real videos**: iPhone HEVC with and without the HEVC Video Extensions, real Live Photo clips,
  the date / GPS / model read from real `.mov` headers, seeking in multi-gigabyte files over USB,
  the frame grab on a month with many videos (one at a time), and `os.startfile` on a real video.
- HEIC and Canon RAW metadata (needs exifread).
- The Library with real photos: real iPhone HEIC (HDR, 48 MP, Live Photos), thumbnail speed over
  USB, a month with thousands of photos, and the size of the thumbnail folder for the whole archive.
- The Map with real data: tens of thousands of GPS pins (the old Atlas handled this with the same
  clustering library, not measured here), the Satellite layer, and the lookup of the real labels
  (non-English names, `Place---Event` labels, names that are not places). The map-by-label only
  helps once the files in the archive carry labels in their names.
- The map on another network (here the tiles and the search were reachable).
- **A real Android phone** (nothing of phase 10 has met one): whether the phone is found under
  This PC by the filter in `Find-Devices` (and nothing else is: a printer, a network place, a
  card reader), what `System.FileName`, `System.Size` and `ModifyDate` give for MTP items,
  whether `CopyHere` with those flags stays silent or shows a Windows window (the shell does
  not honour the flags for every kind of folder), whether its copy is finished when the helper
  says so, the speed of listing and copying thousands of photos (one COM call per file), a
  phone that locks or is unplugged mid-run, two storages (memory card), a camera on a cable
  (PTP instead of MTP), device names with odd characters, the one-hour date shift described in
  the phase 10 section, and PowerShell under `pythonw` on a PC where scripts are restricted by
  policy (Constrained Language Mode would block the COM object: the page then says "Windows
  could not look for the phone").
- **The real iPhone import, end to end**: installing `pymobiledevice3` through `Setup.bat`, the
  Apple Devices driver, pairing/Trust, listing and pulling from a real camera roll (speed, a locked
  phone mid-run, iCloud-optimised photos that are not fully on the phone), and whether running the
  package's asyncio calls one at a time from the job thread behaves as it does with the stand-in.
- **Delete on real drives**: whether the archive's USB drive reports as `DRIVE_FIXED` (so the
  Recycle Bin is used; if it reports as removable, files are removed for good and the pop-up says
  so), `SHFileOperationW` from the server thread under `pythonw`, the `FOF_WANTNUKEWARNING` window
  if Windows would destroy a file (bin switched off or file too big), paths over 260 characters
  (the call does not take them: the delete fails and says so), a video still held open by the
  player (the page stops it and waits 0.4 s first), 500 photos in one go over USB (each file
  without a stored sha256 is read once), and the mirror on a drive without a bin.
- **Duplicates on a real archive**: the time of the first search (every photo is read once for
  its thumbnail; same-size files are read once more for the sha256) over USB; whether `NEAR` 4 /
  `TINT` 12 find a photo re-saved by a chat app or by Google Photos (stronger compression, a
  crop or a border would be missed); how many different photos come up as look-alikes (bursts,
  screenshots, scanned documents); the speed of `similar()` with tens of thousands of looks
  (pure Python, run on every `/api/duplicates` while no search runs); HEIC against JPG copies
  of one photo; a page with 200 groups (tiles are not virtualised).
- **Sort by size on the real archive**: the speed of the two queries with tens of thousands of
  files (each sorts every matching tile, with a sub-query per tile for its twins), and a step
  boundary moving when a file is deleted while the list is open (the list reloads).
- **The slideshow in the real app window** (Edge / Chrome `--app`): `requestFullscreen` from
  the button and from the `S` key, Esc leaving full screen (one Esc should end the show and
  keep the viewer), the wake lock keeping the screen on, real HEVC videos (not playable ones
  are passed after 2.5 s), big photos over USB (the clock starts when the photo has loaded).
- **Export for phone beyond a folder on the PC**: the way from the folder onto a real iPhone
  (Apple Devices sync, iCloud Photos, Google Photos) and whether the phone then shows the
  photo under its taken date (the file is untouched, so its EXIF is; the file's modified date
  is the archive's); a memory card or exFAT stick as the folder (the 2 s date rule, name
  rules); a OneDrive / iCloud Drive folder as the target (the sync program holding files);
  thousands of Favourites in one export over USB; HEIC and Live Photo pairs from a real phone.
- **The iPhone's hearts on a real phone**: whether `/PhotoData/Photos.sqlite` can be pulled over AFC
  at all on current iOS (it may be refused), whether its `-wal` file is needed for recent hearts, the
  table and column names on the owner's iOS version, whether `ZDIRECTORY` + `ZFILENAME` match the
  `/DCIM` paths for every kind of photo (edited `IMG_E*`, bursts, shared-album items), and the size
  of that database (it is copied whole for each import).
- Import of real HEIC, Live Photo pairs and `.AAE` files (names, twins), and real videos (date from
  the header). Without `exifread`, HEIC dates fall back to the file date and the source to `iphone`.
- Import speed and the duplicate check against the real archive (many files of the same size
  would each be fingerprinted once over USB).
- **The real second drive**: the first copy of the whole archive (hours over USB; speed, a drive
  unplugged mid-copy, long paths, exFAT/FAT time stamps and name rules), and the byte-for-byte check
  of ~40,000 files on two USB drives (duration, the two reader threads).
- **The real reminder**: `Register-ScheduledTask` for the current user (it should need no admin
  rights, not confirmed), the task starting `pythonw -m photoatlas --remind` at 19:00, the message
  box, and removal when the switch is turned off.
- The "safe" verdict has only been reached with the stand-in phone (unit tests), never in a browser.
- **Trips and search on the real archive**: whether 50 km / 2 days / a 2-day gap give sensible trips
  for real travel, how many homes a person needs, trips whose photos only have labels (they need
  labels in the file names and a lookup in Map > Places first), the speed of `/api/trips` and of a
  search with a broad place word (a country) over tens of thousands of files, and a trip page with
  thousands of photos (its tiles are not virtualised like the Library's).

## Commands

```
python -m unittest discover tests                 # run tests
python tests/sample_archive.py _dev/Photos --big --trips --videos --dups   # synthetic archive (trips; videos and a Live Photo; duplicates)
python -m photoatlas --no-window --port 8010 --data _dev/data   # dev server with its own data folder (also .claude/launch.json)
python -m photoatlas --make-shortcut              # Desktop shortcut
python -m photoatlas --remind                     # what the scheduled task runs (shows a message box when overdue)
```
