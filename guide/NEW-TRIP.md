# Creating the next trip

Trips are created in the app and stored in the database. Nothing about a trip is added to this repository.

## Steps

1. Open the site and sign in. Either open a destination in **Plan** and press **Create travel guide** (city, length and month are filled in), or open **Guides** and press **+ New trip**.
2. Enter the name (just the city, for example "Lisbon"), the first day and the number of days (up to 45). For a road trip with several hotels tick **Road trip**. Press **Next**.
3. Copy the prompt shown, paste it into ChatGPT or Claude (the free versions are enough), and paste the answer back. `CHATGPT-PROMPT.md` holds a copy of the prompts. If the answer was cut off, the app keeps the places that arrived complete; ask for "the rest" and paste again.
4. Press **Create the trip**.
5. Pick the stops for each day from **Catalogue**. On an empty plan, **Suggest an itinerary** gives a first draft.
6. Add flights, trains and accommodation under **Bookings**.
7. For a road trip, set where you sleep each night under **Trip ⚙ → Places to stay**.
8. Open **Good to know → Fill in with ChatGPT or Claude** for the currency, plugs, entry and visa rules and other practical facts. The notes are written for an Italian passport unless you type another. **Edit by hand** corrects any line. The tab links to the country page on Viaggiare Sicuri, the Italian Foreign Ministry's site: check it before you travel.

## Changing a trip later

- **One day**: open the day in **Itinerary** and press **Edit day**: title, notes, rain plan, start time, morning and afternoon, colour. The same form adds a free day after it or removes it.
- **The whole trip**: **Trip ⚙ → Change dates and details**: first day, number of days, city, language, time zone, hours per half-day, walking pace, currency, Getting around. Stops of removed days go back to the catalogue; bookings keep their own dates.
- **A place**: **More → Edit** on its card, also for its closing days and its long read.
- **Order**: drag a stop by ⋮⋮, or use **Arrange the days** in Itinerary to move stops between days.

## Checklist and export

- **Checklist** starts with ten standard steps (leave, flight, itinerary, visa, hotels, transport, offline maps, insurance), each due some days before the first day. Tick them as you go; add, edit, reorder or remove steps; **Back to the standard list** resets it.
- **Trip ⚙ → Export the guide** makes one document with everything in the guide. **Word document** downloads a .docx; **PDF** opens the print window, where you choose **Save as PDF**. Untick **Include bookings and notes** before sharing the document with someone who should not see them.

## Sharing a trip

1. Open the trip → **Trip ⚙ → Share this trip → Create a link**, and send the link (WhatsApp, email).
2. The person opens it signed in to their own account (they can create one on the spot) and finds the trip under **Shared with you** on the Guides page.
3. Two tick boxes decide what they may do: change the plan and the places, and see the bookings, notes, emergency card and tickets. Without them the trip is to view.

The card lists everyone who opened the link. **Remove** takes one person off; **Replace the link** makes the old link stop working; **Stop sharing** ends everyone's access.

## Backup, archive, delete

- **Trip ⚙ → Download a backup of this trip** saves the guide, plan and bookings as one file. Keep it out of this repository: it contains your bookings.
- **Guides → Import a trip from a file** loads such a file again (refused if a trip with the same id exists).
- **Archive or delete** is on the Guides page and in **Trip ⚙**. Deleting cannot be undone.
