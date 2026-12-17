# Third-party code in this folder (Travel Companion web app)

These files are copies of other people's work, kept here so the site does not load code or fonts from elsewhere.
They are not changed.

| File | What | Version | Licence |
|---|---|---|---|
| `leaflet/` | Leaflet, the map library | 1.9.4 | BSD 2-Clause |
| `supabase.js` | supabase-js, the database client | 2.119.2 | MIT |
| `sortable.min.js` | SortableJS, drag and drop that works by touch | 1.15.6 | MIT (text in `sortable.LICENSE.txt`) |
| `fonts/IBMPlexSans-*.woff2` | IBM Plex Sans, the text typeface: Regular, Medium, SemiBold; the Latin1, Latin2, Latin3 and Pi files of `fonts/split/woff2/` in `ibm-plex-sans.zip`, from https://github.com/IBM/plex/releases/tag/@ibm/plex-sans@1.3.6 | 1.3.6 | SIL Open Font License 1.1 (text in `fonts/IBMPlex-LICENSE.txt`) |
| `fonts/IBMPlexMono-*.woff2` | IBM Plex Mono, for codes and numbers: Regular, Medium, SemiBold; the same four files of each, from `ibm-plex-mono.zip` at https://github.com/IBM/plex/releases/tag/@ibm/plex-mono@2.5.0 | 2.5.0 | SIL Open Font License 1.1 (text in `fonts/IBMPlex-LICENSE.txt`) |
| `fonts/BarlowCondensed-*.woff2` | Barlow Condensed, the heading typeface: Medium, SemiBold; from `fonts/woff2/` at https://github.com/jpt/barlow/tree/1.422 | 1.422 | SIL Open Font License 1.1 (text in `fonts/BarlowCondensed-OFL.txt`) |

To update one, replace the file with the same build from the project's own release and change the version here.

`fonts/fonts.css` is ours: it names the font files for the pages. The font files are not converted or cut down; to update one,
take the file of the same name from the project's release, and compare the `unicode-range` values in `fonts.css` with the release's own CSS.
