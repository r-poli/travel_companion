# Photo Atlas

> This repository is mainly **Travel Companion**, the website for planning trips: see [README.md](README.md).
> Photo Atlas is a separate app kept in the same repository. The two share no code.

One app for a personal photo archive on Windows: bring photos and videos in from the phone or a
camera, keep a second copy on another drive, and look at everything by date, on a map and by
trip. It runs on your own PC, needs no account and no paid cloud storage, and your photos never
leave the computer.

- **Backup**: new photos from an iPhone or an Android phone (over its cable) or from any folder
  or memory card, filed into monthly folders; a copy on a second drive; checks; and a plain answer to "is it
  safe to delete the originals from the phone or from Google Photos?"
- **Library**: every photo and video on a timeline, with search, filters, a viewer and a
  slideshow; or sorted with the biggest files first.
- **Favourites and Best photos**: a heart and a star for the photos you care about most, each
  with a tab of its own; the iPhone's hearts are taken over at backup.
- **Delete**: one photo or many, always after a pop-up, through the Windows Recycle Bin where
  the drive has one.
- **Duplicates**: finds exact copies and look-alikes, and deletes the ones you do not keep.
- **Export for phone**: copies the original files of chosen photos into a folder, ready to be
  put on a phone.
- **Map**: photos and videos where they were taken, by GPS or by the place in the file name.
- **Trips**: your trips, found by the app from dates and places.
- **Videos and Live Photos**: played in the app, with thumbnails and lengths.
- **Help**: a Help page inside the app explains every screen.

> **Status.** The app is complete for the features above and covered by automated tests on
> made-up photos and videos. Some parts have not yet been tried on real hardware, in particular
> the direct iPhone and Android imports and a first copy of a large archive to a second drive. See
> [Status and known gaps](#status-and-known-gaps).

## Contents

- [Install](#install)
- [First start](#first-start)
- [Help](#help)
- [What the app does to your files](#what-the-app-does-to-your-files)
- [What leaves your PC](#what-leaves-your-pc)
- [Where your personal data is kept](#where-your-personal-data-is-kept)
- [If something goes wrong](#if-something-goes-wrong)
- [For developers](#for-developers)
- [Licence](#licence)

## Install

You need a Windows 10 or 11 PC with a recent [Python](https://www.python.org/downloads/)
(developed and tested on 3.14; tick "Add python.exe to PATH" in its installer), and Microsoft
Edge or Google Chrome.

1. Download this folder (on GitHub: **Code > Download ZIP**, then unzip it) and put it where
   you want to keep it.
2. Double-click **Setup.bat**. It installs a few Python packages from pypi.org and puts a
   **Photo Atlas** shortcut on your Desktop.
3. Only if you want to back up an iPhone directly: install the free **Apple Devices** app from
   the Microsoft Store. It brings the driver Windows needs to talk to the phone.

To update later, replace the folder with a newer download and run **Setup.bat** again. Your
settings and catalog are not in this folder, so they are kept.

## First start

1. Double-click **Photo Atlas** on the Desktop. The app opens in its own window.
2. In **Settings**, choose your photo folder (for example `D:\Photos`). Add the mirror folder
   on the second drive when you have one.
3. On **Home**, press **Scan the archive**. The first scan reads every photo once and can take
   several minutes; later scans only look at what is new.

Close the window when you are done. The app stops by itself a couple of minutes later.

## Help

The same help is inside the app, on the **Help** tab.

### Bringing in new photos and videos

Everything is on the **Backup** tab. Each new file goes into a monthly folder and is named by
the date it was taken and the device, for example
`2026\2026_11\2026_11_14_183012_iphone13pro.heic`.

| Where the photos are | What to do |
|---|---|
| iPhone | Plug it in, unlock it, tap **Trust**, press **Back up the iPhone**. The first run copies the whole camera roll; later runs copy only what is new. |
| Camera memory card, USB stick, external drive | Plug it in. Under **From a folder**, choose the card (it shows up as a drive) and press **Import this folder**. |
| Android phone, or a camera on a cable | Plug it in, unlock it, choose **File transfer** on the phone, press **Back up the Android phone**. See below. |
| Photos already on the PC | Use **From a folder**. |

- A photo that is already in the archive is skipped, even under another name.
- A Live Photo and its clip get the same name. Two shots in the same second get `_2`, `_3`.
- Nothing on the phone, the card or in the folder is changed or deleted, and nothing already in
  the archive is renamed or overwritten.
- **Stop** is safe at any time: what was copied is kept, and the next run carries on.

### From an Android phone

An Android phone (and most cameras on a cable) does not show up as a drive, but Windows can
read it. The app asks Windows for the photos, so nothing extra has to be installed.

1. Plug the phone into the PC with its cable and unlock it.
2. On the phone, pull down the notification about USB and choose **File transfer** (some phones
   say **Transfer files** or **MTP**). With "Charging only" the PC sees an empty phone.
3. On the **Backup** tab press **Back up the Android phone**. The first run copies the whole
   camera folder; later runs copy only what is new.

- **What is taken**: everything in the phone's camera folder (`DCIM`), on the phone itself and
  on its memory card.
- **What is not taken**: pictures received in chat apps, downloads and, on some phones,
  screenshots: they are kept in other folders. Photos in the phone's bin are left out too.
- Nothing on the phone is changed or deleted.
- Plug in **one** phone or camera at a time. With two, the app asks you to unplug one.
- Once a phone has been backed up here, **Back up now** includes it whenever it is plugged in,
  and passes over it when it is not.
- It is slower than a memory card: Windows hands the files over one by one.
- **"No Android phone was found"**: unlock the phone, choose File transfer again, try another
  cable or USB socket, and check that the phone appears under **This PC** in File Explorer.
- An iPhone is never read this way: use **Back up the iPhone**.

### The second drive, and "is it safe to delete?"

Choose the mirror folder in **Settings** (for example `E:\Photos`). From then on **Back up
now** does everything in one go: new photos from the phone (an iPhone, or an Android phone that
was backed up here before), every file the second drive lacks, and a check that each file is on
both drives with the same size.

| The top line says | It means |
|---|---|
| **Safe to clear Google Photos** (green) | The phone was backed up completely, and everything is on both drives. |
| **Both drives hold the same files** (green) | The drives match, but no phone has been backed up with this app yet. |
| **New photos are not on the second drive yet** (amber) | Press Back up now with the second drive plugged in. |
| **The last iPhone backup did not finish** (or **Android phone**; amber) | Plug the phone in and press Back up now. |
| **On the main drive only** (amber) | No second drive chosen in Settings. |
| **Problem: do not delete anything yet** (red) | The last check found files missing or not the same. They are listed. |

- **Nothing on the second drive is ever replaced.** The app adds what is missing there, and
  removes only the photos you deleted yourself with the app's Delete. If you delete or rename a
  photo on the main drive with Windows, the old copy on the second drive stays.
- **When a file is not the same on both drives** the app tells you and leaves both alone.
  **Compare byte for byte** says which copy is damaged. Remove the damaged copy in Windows; if
  it was on the second drive, Back up now copies it again; if it was on the main drive, copy the
  good file back by hand.
- **Compare byte for byte** reads every file on both drives, so it takes hours on a large
  archive. You can stop it; next time it starts with the files not checked yet.
- **Remind me to back up** (Settings, off by default) adds one daily task to Windows that shows
  a message when the last phone backup is older than the number of days you set. Unticking the
  box removes the task.

### The Library

- Photos and videos are grouped by month, newest first. The list on the left jumps to a month.
- Filter by **With a place / No place yet**, by **Device**, by **Type** (photos, videos,
  Live Photos) and with **Show** (Favourites, Best photos).
- **Search**: every word you type must match. A word can be
  - a place: `beijing`, or `china` once the place names have been looked up in Map > Places
    (photos whose own GPS is within about 10 km of that place are found too);
  - a year, a month or a day: `2019`, `november` (or `novembre`), `2019-11`, `2019-11-12`;
  - a device: `canon`, `iphone13pro`;
  - part of a file or folder name: `IMG_0001`, `Delft`;
  - `video`, `favourites` or `best`.

  For example `kyoto 2021 canon`. The search uses names, dates and places only; it does not
  look inside the pictures and does not use the internet.
- **Sort**: choose **Biggest files first** to see what takes the most room on the drive,
  usually long videos. Each tile shows its size, and the top line shows the size of everything
  listed. The size counts what belongs to a photo (its RAW file, the clip of a Live Photo),
  because Delete removes those with it. The filters and the search still work, so **Type:
  Videos** with this order lists your biggest videos. **Newest first** brings the months back.
- Click a photo to open it. Arrow keys move to the next and previous one, a click zooms,
  **Details** (or the `I` key) shows date, device, place, camera, length and file, `Esc` closes.
- **Slideshow** (or the `S` key) in the viewer shows the photos one after the other, on the
  whole screen, starting with the open photo and in the order of the list you opened it from.
  For a slideshow of your best photos, choose **Show: Best photos** first and open the first
  one; it works the same from a trip and from the Map. The small list next to the button sets
  how long each photo stays (3, 5, 10 or 20 seconds). A video plays to its end; a Live Photo
  is shown as a photo. `Space` pauses, the arrow keys go back and forward, `F` and `B` give
  the heart and the star, `Esc` or a click stops it. It stops by itself after the last photo.
- **Select** lets you click several photos and then mark, export or delete them together.
- A RAW file with a JPG next to it, and a Live Photo with its clip, are shown once.
- Thumbnails are made the first time you see a photo. **Make all thumbnails** prepares them
  all, so you can browse with the drive unplugged (opening a photo full size needs the drive).

### Favourites and Best photos

Two marks you can give to any photo or video: a heart (**Favourite**) and a star (**Best
photo**). Use them as you like; one way is the heart for photos you are fond of and the star
for the few you would print or show.

- Open a photo and press **Favourite** (or the `F` key) or **Best photo** (or `B`). Press again
  to take the mark away. A photo can have both.
- Marked photos show a small heart or star in their corner, in the Library, on the Map and in
  Trips.
- To see only them, open the **♥ Favourites** or **★ Best photos** tab at the top. Each is the
  Library showing only those photos, so the search box, the filters, Select, Export and the
  slideshow work there too. You can also choose them under **Show** in the Library, or type
  `favourites` or `best` in the search box (also with other words: `best 2019`).
- **Hearts from the iPhone**: when you back up the iPhone, the app also asks the phone which
  photos have a heart in its Photos app and gives those a heart here. If the phone does not
  give that list, the backup carries on without it. A heart you take away here stays away. An
  Android phone's favourites are not read.
- The marks are kept in the app's own catalog. Your photo files are not changed, and nothing is
  sent back to the phone.
- To mark many photos at once, press **Select** in the Library, click the photos, then press
  Favourite or Best photo in the bar that appears.

### Deleting photos

Delete removes the photo from your main drive. It is the only thing in the app that deletes a
file, and it never happens without a pop-up that you confirm.

- **One photo**: open it and press **Delete…** (or the `Delete` key).
- **Several photos**: in the Library press **Select**, click the photos (Shift-click picks a
  row of photos in one month), then press **Delete…**. At most 500 at a time.
- **The pop-up** names the photos and anything that goes with them: the RAW file of a photo,
  the clip of a Live Photo, an edit file. It also says where they go. Cancel is always the safe
  button.
- **Where they go**: into the **Windows Recycle Bin** when the drive has one (built-in drives
  and USB hard drives do). From there you can put a photo back until the bin is emptied; scan
  the archive on Home afterwards and it is in the Library again. A memory stick, a memory card
  or a network folder has no Recycle Bin: the pop-up then says in red that the photo is removed
  for good.
- **The second drive**: its copy stays until the next **Back up now**, which removes it there
  too. Until then it is your safety net. The Backup page says how many are waiting.
- **The iPhone**: nothing is deleted on the phone, and a later iPhone backup does not bring a
  deleted photo back.
- The main drive must be plugged in, and no backup or scan may be running.
- The Backup page keeps a list, **Photos you deleted**: what, when, and where it went.

### Duplicates

The **Duplicates** page finds photos that are on the drive more than once, and lets you delete
the ones you do not want. Press **Look for duplicates**. The first search reads every photo
once, so on a big archive it takes a long time; you can press Stop and carry on another day,
because what was compared is kept. Later searches only look at what is new.

- **Exact copies** are the same file twice, down to the last byte (for example `photo.jpg` and
  `photo_2.jpg`). The app proposes which one to keep, shown with a green frame: the copy that
  has its RAW file or clip, that sits in its month folder, with the plainest name. **Keep this
  one** under another copy changes that. **Delete the other copy…** clears one group; **Delete
  all extra copies…** clears them all (500 at a time).
- **Look-alikes** are pictures that look the same but are not the same file: a photo saved
  again smaller, or sent through a chat app. Two shots taken a moment apart can look the same
  too, so here **nothing is chosen for you**. Click a photo to see it large, tick **Delete**
  under the ones you do not want, then press **Delete the ticked…**. If they are different
  photos, press **These are different photos** and the group is not shown again.
- **At least one photo of every group stays.** The app does not let you tick them all.
- **Deleting works as everywhere else**: a pop-up lists the files and says which photo you
  keep; they go to the Windows Recycle Bin when the drive has one; an iPhone backup does not
  bring them back; the Backup page lists them.
- **Hearts and stars** on a deleted duplicate move to the photo you keep.
- **The second drive**: a duplicate's copy is removed there at a **Back up now**, but only once
  the photo you kept is on the second drive too.
- Videos are only found as exact copies, not as look-alikes.

### Export for phone

Export copies chosen photos into a folder, so that you can put them on a phone. You get the
**original files**: full quality and size, not converted, not made smaller. Nothing in your
archive is changed.

- **What to export**: in the Library press **Export…** and choose **All Favourites** or **All
  Best photos**. For your own choice, press **Select**, click the photos (at most 500 at a
  time), then press **Export…** in the bar.
- **Where to**: choose a folder with **Browse…**. To make a new folder, choose where it goes
  and type its name at the end. The app remembers the folder for next time. It must be a folder
  of its own, not inside your photo archive or its copy on the second drive.
- **Nothing in that folder is replaced.** A photo that is already there is not copied again, so
  you can export into the same folder as often as you like. If another file has the same name,
  the copy is called `name (2).jpg`.
- **RAW files and Live Photo clips** are left out unless you tick the box. A phone does not
  need a RAW file; tick the box when you want the clip of a Live Photo too.
- iPhone photos stay as they are (HEIC). A photo taken with a camera stays JPG.
- **Stop** is safe: what was copied is kept, and no half-copied file is left.
- **From the folder to the phone**: that step is yours, with what you already use. For example
  sync the folder to an iPhone with the Apple Devices app, or upload it to iCloud Photos or
  Google Photos. The app does not send anything to the phone or to the internet.
- The main drive must be plugged in, and no backup or scan may be running.

### Videos and Live Photos

- Videos sit in the Library, on the Map and in Trips next to the photos. Their tile shows a
  play mark and the length. Click one to play it; drag the bar to jump.
- A video's tile gets its picture the first time the app can play it. Until then it shows the
  word Video.
- If a video cannot be played inside the app, a button opens it in the Windows player. This is
  common for iPhone videos (HEVC) on a PC without Microsoft's **HEVC Video Extensions**, and
  for older AVI and WMV files.
- A Live Photo has a **LIVE** mark. Open it and press **Play Live Photo** to see its clip.

### The Map and Places

- **Solid circles and picture pins**: photos and videos that carry their own GPS. A circle
  with a number is a group; click it to zoom in.
- **Dashed circles**: photos without GPS, placed by the place name in their file name
  (`..._canon_Beijing.jpg`). They sit on the town centre, so the position is approximate.
- Click a pin or a circle to open those photos. In the viewer, **Show on map** takes you to the
  photo's spot. The button at the top right switches between street map and satellite.
- **Map > Places** lists every place name found in your file names. Press **Look up** once
  (about one name per second, each name only once), then check the matches. **Change** lets you
  search again or click the map; **Not a place** is for names of people or events.

A photo's own GPS always wins over the place name.

### Trips

A trip is two or more days in a row with photos more than 50 km from home.

1. The first time, tell the app where home is: accept its suggestion, or choose the spot on
   the map. Change it later with the **Home** button, or in Settings.
2. If you have lived in more than one place, add each as a home; otherwise those years show up
   as one very long trip. A long trip offers an **I lived here** button.
3. Click a card to see the trip: a small map and the photos day by day. **Rename** gives it
   your own title; **Hide this trip** takes it off the list.

Trips are worked out again each time you open the tab, so new photos and corrected places show
up by themselves. Your titles and hidden trips are kept.

### Which files the app can show

| Kind of file | In the app |
|---|---|
| JPG, PNG | Shown as they are. |
| HEIC (iPhone), TIFF | Shown. HEIC needs the package that Setup installs. |
| RAW (CR2, DNG) | Shown through the JPG with the same name, when there is one. A RAW file on its own is listed, kept and backed up, but has no picture. |
| MP4, MOV | Played in the app when Windows can decode them; otherwise opened in the Windows player. |
| AVI, WMV | Listed with the videos; usually opened in the Windows player. |
| Anything else in the photo folder | Counted, kept and copied to the second drive, but not shown as a picture. |

Every file in the photo folder is backed up to the second drive, whether the app can show it or
not.

## What the app does to your files

Nothing that is already on either drive is renamed, moved or changed, and nothing on the phone
is touched. A photo is deleted only when you press Delete and confirm the pop-up (see
[Deleting photos](#deleting-photos) and [Duplicates](#duplicates)); its copy on the second
drive is then removed at the next backup. Looking for duplicates only reads the photos. On the
main drive the app writes three things:

- new photos from a backup, in their monthly folders;
- `<photo folder>\_incoming\`, where a file waits while it is being copied and checked;
- a copy of its catalog in `<photo folder>\_photoatlas\`, so the catalog travels with the drive.

On the second drive it writes the files that drive does not have yet, and the same catalog
copy. A file that is being copied is called `name.pa-part` until it is complete.

The only other place the app writes photos to is the folder you choose in **Export…** (see
[Export for phone](#export-for-phone)). It adds copies there, and never replaces or removes a
file of yours in that folder.

Hearts and stars are kept in the catalog, not in the photo files. To read the iPhone's hearts,
a backup copies the phone's own list of photos into your data folder for a moment, reads which
ones have a heart, and removes the copy again. Nothing is written on the phone.

An Android phone is read through Windows itself: while a backup of it runs, the app keeps a
small Windows PowerShell helper going in the background (no window), which asks Windows for the
list of photos and has Windows copy each one into `_incoming`. It only reads the phone.

The reminder, when switched on, is one task named **Photo Atlas reminder** in Windows' Task
Scheduler. Nothing else is installed into Windows.

## What leaves your PC

The Map needs the internet for two things, and nothing else is ever sent:

- **Map pictures.** The map background is downloaded from OpenStreetMap (street map) or Esri
  (satellite). They see which part of the world you are looking at, not your photos.
- **Place names.** Looking up a place sends only the name, for example "Delft", to
  OpenStreetMap's search. No photos, file names, dates or coordinates.

Without internet the rest of the app works as usual; the map background stays grey.

## Where your personal data is kept

The app's folder holds only the program. Everything personal is kept apart from it, in your own
Windows profile:

```
%LOCALAPPDATA%\PhotoAtlas\        (usually C:\Users\<you>\AppData\Local\PhotoAtlas)
    settings.json      your folders, the reminder, your homes, the last export folder
    catalog.sqlite     what the app knows about your photos, the places you checked, run history
    thumbs\            the small pictures
    photoatlas.log     what happened, for troubleshooting
    reminder.json      when the reminder last showed
```

The exact folder is shown at the bottom of the **Settings** and **Help** pages. To move to a
new PC, copy that folder across. To start afresh, close the app and remove it; your photos are
not in it.

## If something goes wrong

- Nothing happens on double-click: start **Photo Atlas.bat** in the app's folder instead, and
  look at `photoatlas.log` in your data folder (see above).
- "Dates and GPS are read from JPG files only": run **Setup.bat** again.
- "No iPhone was found" or "This PC has no iPhone driver yet": check the cable, unlock the
  phone, tap Trust, and make sure the Apple Devices app is installed. If it still fails, copy
  the photos off the phone with Windows and use **From a folder**.
- "The iPhone reader is not installed on this PC": run **Setup.bat** again.
- "No Android phone was found": unlock the phone, choose **File transfer** in its USB message,
  try another cable or socket, and check that the phone shows under **This PC** in File
  Explorer. If it still fails, copy the photos off the phone with Windows and use **From a
  folder**.
- "The second drive is not connected": plug it in and check the mirror folder in Settings.
- "The reminder could not be switched on": Windows refused to add the task. The app works
  without it; the box stays unticked.
- A video says Windows cannot play it: press **Open in the Windows player**. To play iPhone
  videos inside the app, install Microsoft's HEVC Video Extensions.
- The map is grey, or a lookup says it could not reach the search: check the internet
  connection and try again. Names that were not looked up are kept for next time.
- The Map shows no dashed circles: they need place names in the file names, and a lookup in
  **Map > Places**.
- Trips shows no trips, or a trip has no name: look up the place names in **Map > Places**
  first, and check that Home is right.
- Trips shows one trip that lasts months: you lived there. Open it and press **I lived here**.

---

## For developers

Photo Atlas is a local web app: a Python standard-library HTTP server on `127.0.0.1` with a
JSON API, an SQLite catalog, and a single page in plain JavaScript. There is no build step, no
framework and no service to run. [CLAUDE.md](CLAUDE.md) is the full developer reference
(architecture, data model, every route, the invariants, and what has and has not been verified).

### Layout

```
photoatlas/              the app (python -m photoatlas)
    __main__.py          start the server, open the window, stop when the window is gone
    server.py            HTTP server, JSON API, pictures and video streaming
    settings.py          the data folder and settings.json
    catalog.py           SQLite schema and migrations
    scanner.py           reads the archive into the catalog (read-only)
    naming.py            the file naming convention
    metadata.py          dates, GPS, camera, video length
    importer.py          the only code that adds files to the archive
    iphone.py            the iPhone camera roll over the cable (pymobiledevice3)
    portable.py          an Android phone or a camera over the cable, read through Windows
    portable.ps1         the PowerShell helper it runs (lists the device, copies one file)
    mirror.py            the only code that writes on the second drive
    remove.py            the only code that deletes a file (the user's Delete, and duplicates)
    duplicates.py        finds exact copies and look-alikes (reads only)
    export.py            copies the original files of chosen photos into a folder the user names
    health.py            the backup verdict and health list
    reminder.py          the opt-in Windows scheduled task
    library.py           timeline queries and the search
    places.py, geocode.py   place labels and their lookup (the only outbound call about photos)
    trips.py             trips worked out from dates and positions
    thumbs.py            thumbnails and on-screen copies
    shortcut.py          the Desktop shortcut
    web/                 index.html (shell, CSS, Home, Settings, Help), library.js, map.js,
                         trips.js, backup.js, duplicates.js, vendor/ (Leaflet and
                         leaflet.markercluster)
tests/                   unittest suites and sample_archive.py (builds made-up archives)
Setup.bat                one-time setup for users: pip install + Desktop shortcut
Photo Atlas.bat          fallback launcher
requirements.txt         exifread, pillow, pillow-heif (each optional at run time)
requirements-iphone.txt  pymobiledevice3, pinned (optional: the iPhone button needs it)
```

### Run from source

```
python -m pip install -r requirements.txt
python -m unittest discover tests
python tests/sample_archive.py _dev/Photos --big --trips --videos --dups
python -m photoatlas --no-window --port 8010 --data _dev/data
```

Then open `http://127.0.0.1:8010/` and choose `_dev/Photos` (as a full path) in Settings.
`--data` keeps the development settings and catalog in the project's git-ignored `_dev`
folder instead of your own profile. Other switches: `--make-shortcut`, `--remind`, `--port`.

### Tests

`python -m unittest discover tests` runs everything in about two minutes. The tests build their
own small archives in a temporary folder (JPEG, HEIC and playable MP4 files are generated by
`tests/sample_archive.py`), never touch the network, never create a scheduled task, never put a
file in the Recycle Bin and never look for a real phone: the server's `search`, `schedule`,
`opener`, `discard` and `android` hooks are replaced by stand-ins, and the iPhone is a stand-in
with the same functions as the real library. One program is started: on Windows, two tests in
`test_phase10.py` run the real PowerShell helper (`portable.ps1`) against a made-up folder in
the temporary folder, standing in for "This PC" (`PA_PORTABLE_ROOT`).

### Personal data stays out of the repository

- **Run-time data** lives in the data folder, not in the code folder: `PHOTOATLAS_DATA` or
  `--data` if given, else `data/` next to the code if an earlier setup left a `settings.json`
  there, else `%LOCALAPPDATA%\PhotoAtlas` (`settings.default_data_dir()`).
- **`settings.json`** keys: `archive`, `mirror` (folders), `port`, `remind`, `remind_days`,
  `homes` (`[{lat, lon, name}]`), `export` (the last export folder). It is written by the
  Settings page, the Home dialog and an export; unknown keys are ignored
  and missing ones take the defaults in `settings.DEFAULTS`.
- **`.gitignore`** keeps out `data/`, `_dev/`, every common photo and video type, zip files,
  `CLAUDE.local.md` (private notes for Claude Code) and local tool settings.
- Use made-up photos only (`tests/sample_archive.py`). Do not commit real photos, real file
  names or real coordinates, including in tests and screenshots.

### Rules the code keeps

- Photos on the phone (iPhone or Android) are only read, and photos on the archive and the
  mirror are never modified. The archive is written only by `importer.py` (never over an existing name) and the
  mirror only by `mirror.py` (a file that exists there is never replaced).
- A file is deleted only by `remove.py`: the photos the user confirmed in the pop-up (the
  server checks that the list is the one that was shown), through the Windows Recycle Bin
  where the drive has one. The mirror's copy of such a file is removed at the next copy, and
  only when it has the deleted file's size and the file is not back on the archive.
- A duplicate is deleted only together with the name of a photo that stays (`keep`): that photo
  must be in the Library, on the drive, and not being deleted in the same request. Its copy on
  the mirror goes only once the kept photo is on the mirror. `duplicates.py` deletes nothing.
- An export (`export.py`) only reads the archive and copies files byte for byte into the folder
  the user named, which may not be inside (or around) the archive, the mirror or the data
  folder. It never replaces a file there and removes only its own unfinished `*.pa-part`.
- "Safe to clear" is said only after a copy whose check found nothing missing, different or
  failed, with nothing added since, and a complete phone import (each kind of phone that was
  ever backed up must have finished its latest run).
- The only programs the app starts: the Windows player for a video the user asked to open, and
  Windows PowerShell for its own housekeeping (the Desktop shortcut, the opt-in reminder task,
  and the helper that reads an Android phone, which is given no path from a request).
- The server listens on `127.0.0.1` only; every request must carry the app's own `Host`, and
  POSTs a matching `Origin` and a JSON body. Static files come from a fixed list.
- Text from file names never goes into HTML as a string: the page builds elements with `h()`.
- The only outbound calls are map tiles and the place-name search (the name only).
- No build step, no services: it must start by double-click after `pip install -r requirements.txt`.

### Status and known gaps

Verified with automated tests and by hand in a browser, on made-up archives. **Not yet verified
on real hardware:**

- the direct iPhone import end to end (driver, pairing, a real camera roll, a phone locked
  mid-run, photos that are only in iCloud);
- **the Android import with a real phone.** The helper has only read a made-up folder standing
  in for the phone. Not tried: how Windows reports a real phone's files (names, sizes, dates),
  whether Windows shows a window of its own while copying, the speed with thousands of photos,
  a phone that locks mid-run, a camera on a cable, and whether the dates Windows gives shift
  by an hour between summer and winter (then every photo would be read once more and found to
  be in the archive already);
- taking over the iPhone's hearts: they are read from the phone's own photo database, which
  Apple does not document and may not hand out over the cable on every iOS version. When it
  cannot be read, the backup carries on without the hearts;
- reading dates and GPS from real HEIC and RAW files through `exifread`;
- a first copy of a large archive to a second drive over USB, and the byte-for-byte check;
- Delete on a real archive drive: whether an external drive is seen as one with a Recycle Bin,
  very long file names, and a video that is still open in the player;
- Duplicates on real photos: how long the first search takes over USB, and how well the
  look-alike search does (photos it misses, and different photos it shows as look-alikes, for
  example a burst or a set of screenshots). It has only seen made-up pictures;
- Export for phone with a real phone: the folder has only been a folder on the PC. Not tried:
  getting the files from the folder onto an iPhone (Apple Devices, iCloud, Google Photos), a
  memory card or a cloud-synced folder as the target, and a long export (progress, Stop);
- the slideshow in the real app window: going to the whole screen and back with `Esc`, and
  keeping the screen on (in the development browser the page was not allowed full screen), and
  a slideshow over iPhone videos that Windows cannot play;
- the launch chain on a fresh PC (`Setup.bat`, the shortcut, the app window, the automatic stop);
- the Windows scheduled task for the reminder;
- real iPhone videos (HEVC) and Live Photos in the viewer, and big videos over USB;
- speed with tens of thousands of files (scan, map pins, trips, search).

Two tabs, **Phone** (send chosen old photos back to the iPhone with a place) and **Organise**
(preview, apply and undo for renames), are placeholders and not built.

### Third-party code

`photoatlas/web/vendor/` holds [Leaflet](https://leafletjs.com) 1.9.4 (BSD 2-Clause) and
[Leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) 1.5.3 (MIT), copied
in so the app needs no CDN. Their notices are in
[THIRD_PARTY.md](photoatlas/web/vendor/THIRD_PARTY.md). Map data © OpenStreetMap contributors;
satellite imagery © Esri and its providers. Place lookups use OpenStreetMap's Nominatim under
its usage policy (one request per second, results kept).

## Licence

[MIT](LICENSE).
