# Travel Companion

A small web app for anyone flying standby from London, in four sections. **Explore** shows where in the world is good to visit in each month. **Plan** ranks 200 non-stop British Airways destinations by how beautiful they are and how good the weather is in the month you travel, prices each option, and lets invited friends choose the places they would most like to go. **Guides** holds a private day-by-day guide for each trip. **Flights** is a private flight log with a map and statistics. Only Explore is open to everyone.

**Live site:** https://r-poli.github.io/travel_companion/

This is a personal project. It is not affiliated with, endorsed by or connected to British Airways, and every price, flight time and score in it is an estimate.

## What it does

**Plan** is a ranked list. You choose how long you have (a long weekend of 3 nights, a week plus weekend of 8, or a long holiday of 14) and the month, and the list re-ranks. Each destination shows its match score, beauty score, weather for that month, approximate flight time, and a price split into taxes and fees and accommodation. Opening a row shows the highlights, the recommended length of stay, the price for all three trip lengths, a month-by-month weather strip, a country snapshot, and links to Google Maps.

**Explore** is a country-level map of tourism scores by month, built from weather and UNESCO culture and nature sites, with filters for safety, cost level, flight time and UK no-travel advice. The month and the safety, cost and no-travel filters stay in step across both sections.

## Who can see what

| | Admin | Travel companion | Friend | Public |
|---|---|---|---|---|
| Explore | See | See | See | See |
| Plan: destinations, weather, prices | See | See | See | No |
| Plan: picks | See all | Own | Own | No |
| Plan: wishlist and personal links | Edit | No | No | No |
| Guides: day plan and catalogue | Edit | Edit (their trips) | No | No |
| Guides: bookings and notes | Edit | See (their trips) | No | No |
| Guides: create, rename, archive, delete | Edit | No | No | No |
| Flights | Own log | No | No | No |

There is one admin, who signs in with an email and password from the home screen. Nobody else has an account.

## For friends: sending your picks

Open the personal link you were sent, choose up to 10 places as your **Top 10** and up to 40 more as **Interested**. Your picks are saved under your link; you can come back and change them. You can also mark places as **Not interested** (kept on your device only), and the **Show** filter lists your Top 10, Interested, Not interested or Undecided places. You see the same ranking, weather, flight times and prices as the admin, but not the admin's wishlist or anyone else's picks.

## For travel companions

If the admin added you to a trip, **Guides** appears in the ribbon of your personal link. Enter the password you were sent. You can change the day-by-day plan and the catalogue of places for that trip, and read the bookings, the notes and the **Good to know** page.

## For the admin

- **Plan:** mark each destination Undecided, Wishlist, Visited or Not interested; create a personal link per friend under **Share with friends**; see who picked what on every destination.
- **Guides:** create a trip from a destination in Plan (**Create travel guide**) or with **+ New trip**; draft the catalogue by pasting a prompt into ChatGPT or Claude and pasting the answer back; add bookings; fill in **Good to know** (currency, plugs, entry rules and other practical facts); tick off the travel **Checklist**; export the whole guide as a Word document or PDF; add travel companions and download a backup under **Trip ⚙**. See `guide/NEW-TRIP.md` and `guide/CHATGPT-PROMPT.md`.
- **Flights:** a private flight log with a world map (airports sized by use, routes as curved lines) and statistics for distance, time in the air and an estimated CO₂e share; a hand-ticked list of countries visited; and a share card, a picture with the headline numbers and nothing else.

## Where data is stored

The site itself is static files and contains no personal data. Data lives in one Supabase project, whose address and publishable key are in `config.js`:

- **Plan:** the wishlist, the personal links and each friend's picks, reachable only through database functions that check the admin's sign-in or the friend's link.
- **Guides:** trips, plans and bookings, readable and writable only by the admin, and by a travel companion through database functions that check their link, their password and the trip.
- **Flights:** the flight log and the list of countries visited, readable and writable only by the admin.

Filter choices and a copy of opened trips for offline use are kept in the browser on the device you use.

## How the numbers are worked out

| Figure | Method |
|---|---|
| Routes | 200 destinations with non-stop flights from Heathrow, Gatwick or London City, from FlightConnections' British Airways route list, November 2026. Seasonal routes are included. |
| Flight time | Estimated from great-circle distance out of Heathrow, averaged across both directions. |
| Taxes and fees | Per-person estimate for an economy return: UK Air Passenger Duty at 2026/27 rates plus typical airport charges. No fare is included. |
| Accommodation | A rough typical nightly price for a whole-place rental for two, outside peak weeks. |
| Beauty | An editorial score out of 10. |
| Weather | An editorial rating from 1 to 5 for each month, for the kind of trip the place is best for. |
| Match | 5.5 × beauty + 6 × weather + 1.5 × the country's tourism score for the month, out of 100. Where the map has no data for a country: 6.5 × beauty + 7 × weather. |
| Trip fit | Each destination has a recommended range of nights and is hidden when the trip is too short or much too long for it. |

Routes and prices change. Check the airline and official travel advice before you book or travel.

## Running it

The route planner is one file, `index.html`. The trip guides live in `guide/`, the flight log in `flights/`, and the libraries the site uses in `vendor/`. `config.js` holds the Supabase address and publishable key for all of them. `sw.js`, `manifest.webmanifest` and the two icons make the whole site installable and usable offline. Host the folder on any static host. The route list works offline; maps need a connection the first time an area is viewed.

To publish on GitHub Pages: upload everything to a public repository, keeping the folder structure, then go to Settings, Pages, choose "Deploy from a branch", select `main` and `/ (root)`, and save.

## Data sources and credits

- Route list: [FlightConnections](https://www.flightconnections.com/)
- Air Passenger Duty rates: [GOV.UK](https://www.gov.uk/guidance/rates-and-allowances-for-air-passenger-duty)
- Weather data and scoring formula for the map: [WeatherSpark](https://weatherspark.com)
- Culture and nature: [UNESCO World Heritage Centre](https://whc.unesco.org/en/list/)
- Safety: [Travel Risk Calculator](https://www.travelriskcalculator.com/travel-risk-index)
- No-travel list and advice links: [UK FCDO travel advice](https://www.gov.uk/foreign-travel-advice)
- Cost level: [HelloSafe](https://hellosafe.com/travel-insurance/budget-travel-ranking-countries) and the [Numbeo Cost of Living Index](https://www.numbeo.com/cost-of-living/rankings_by_country.jsp)
- Map: [Leaflet](https://leafletjs.com/) 1.9.4, basemap tiles by [Esri](https://www.esri.com/); trip-guide maps by [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
- Database client: [supabase-js](https://github.com/supabase/supabase-js) (MIT)
- Type: Barlow Condensed, IBM Plex Sans and IBM Plex Mono via Google Fonts

Safety, cost and travel-advice figures are snapshots and go out of date. Always check your own government's current advice.

## Licence

The page's own code, design, text and editorial scores are licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): you may share and adapt them for non-commercial purposes with credit. Commercial use is not permitted without permission. Third-party data, map tiles, fonts and Leaflet remain under their owners' terms; see [LICENSE](LICENSE).
