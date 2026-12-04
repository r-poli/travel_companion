# Prompts for ChatGPT or Claude

Use these with ChatGPT or Claude (the free versions are enough) to produce the data for a new trip guide. The app builds the same prompts for you with the dates filled in; this file is a copy to keep, in case you want to prepare the data in advance or adjust the wording.

How it fits together:

1. In the planner, open a destination and press **Create travel guide**; or in Guides press **+ New trip**. Fill in the name, first day and number of days, then press **Next**.
2. Paste prompt 1 below into the assistant (or use the one the app shows), with the parts in [SQUARE BRACKETS] replaced.
3. Copy the whole answer into the box "The answer" and press **Create the trip**.
4. Choose the stops for each day from the **Catalogue** tab.

Use the same dates in the prompt and in the app; the app uses them to mark places closed on a given weekday. Give the assistant the neighbourhood you are staying in, not the exact address. Opening hours, prices and coordinates from an assistant can be wrong or out of date, so check the ones that matter before travelling.

If the answer stops halfway, write "continue" and paste both parts into the box, one after the other. The app recovers every complete place and ignores the broken one.

## 1. Catalogue for a new trip

```
You are an expert travel guide. Prepare the catalogue of places for a trip to [CITY, COUNTRY].
Dates: [from WEEKDAY AND DATE to WEEKDAY AND DATE, with the year].
Staying in: [NEIGHBOURHOOD].
Travellers and interests: [WHO IS TRAVELLING, CHILDREN'S AGES, WHAT YOU LIKE, WHAT TO AVOID].

Exact structure of the answer:
{"base":{"lat":0.0000,"lon":0.0000},"sunset":"HH:MM","categories":{"key":"Label"},"places":[{"name":"name of the place","area":"neighbourhood","lat":0.0000,"lon":0.0000,"cat":"one key from categories","indoor":false,"hours":1.5,"kid":1,"closed_weekdays":[1],"times":"opening hours","tip":"one practical tip, one sentence","desc":"two sentences, 45 words at most","wiki":"title of its Wikipedia page","stars":4,"price":"rough price, or Free","free":false,"visit":"Inside or Outside","sunset":false}],"transport":"text"}

- "base": the coordinates of the area where we are staying.
- "sunset": the time of sunset on those dates.
- "categories": 4 to 6 categories that suit the city, with short lowercase keys without spaces.
- "places": [NUMBER, for example 24] places, from the most important to the lesser known, mixing museums, walks, viewpoints, food and places that suit the travellers described.
- "transport": 5 to 8 sentences on getting around: tickets, the airport link, useful lines.
Rules:
- Answer ONLY with one block of valid JSON: no text before or after, no comments, no trailing commas.
- Decimal coordinates with 4 digits, as precise as you can.
- "hours" is the length of the visit in hours (0.5, 1, 1.5…). "stars" goes from 1 to 5: use 5 only for the unmissable.
- "kid": 0 not suitable for small children, 1 fine, 2 great.
- "closed_weekdays": weekly closing days with 1=Monday … 7=Sunday; [] if always open.
- "sunset": true only for viewpoints that are at their best at sunset. "indoor": true if it is under cover (useful in rain).
- Write every text in [English or Italian]. If you are unsure of an opening time or a price, write "to be checked".
```

A free assistant handles about 20 to 28 places in one answer. For more, create the trip first and then use prompt 2.

### Road trips

For a trip by car with several places to sleep, tick **Road trip** in the app's form; the app adds these lines to the prompt for you. By hand, add this sentence after the travellers line:

```
Trip type: a road trip by car, sleeping in different places along the way.
```

add this just after `"base":{...},` in the structure:

```
"stays":[{"name":"town or area where we sleep","lat":0.0000,"lon":0.0000,"nights":2}],
```

and add this bullet:

```
- "stays": the places where we sleep, in travel order, with the nights in each; the nights must add up to [NUMBER OF NIGHTS]. Spread the places to visit along the whole route, near these stays and between them.
```

The app assigns the stays night by night. You can change them later under **Trip ⚙ → Places to stay**.

## 2. More places for an existing trip

In the app: open the trip, **Catalogue → More places with AI**. The app lists the places you already have, so prefer its version. By hand:

```
I am preparing a trip to [CITY]. I already have these places: [LIST OF NAMES, separated by semicolons].
Suggest 10 more places, different from these, using only these categories: [THE TRIP'S CATEGORY KEYS].

Exact structure of the answer:
{"places":[{"name":"name of the place","area":"neighbourhood","lat":0.0000,"lon":0.0000,"cat":"one key from categories","indoor":false,"hours":1.5,"kid":1,"closed_weekdays":[1],"times":"opening hours","tip":"one practical tip, one sentence","desc":"two sentences, 45 words at most","wiki":"title of its Wikipedia page","stars":4,"price":"rough price, or Free","free":false,"visit":"Inside or Outside","sunset":false}]}
Rules: the same as in prompt 1.
```

## 3. Long reads for the guide

In the app: open the trip, **Trip ⚙ → Add long reads with AI**. It asks for four places at a time, starting with the ones in your plan. By hand:

```
Write a short travel-guide read for each of these places in [CITY]: [UP TO 4 NAMES, identical to those in the catalogue, separated by semicolons].

Exact structure of the answer:
{"reads":[{"name":"exactly the name I gave you","minutes":3,"sections":[{"title":"Why go","paragraphs":["first paragraph","second paragraph"]},{"title":"In practice","paragraphs":["practical advice"]}]}]}

Rules:
- Answer ONLY with one block of valid JSON: no text before or after, no comments, no trailing commas.
- Two sections per place and 120–180 words in all. Concrete facts: the history in brief, what to look at, how to organise the visit.
- Write in [English or Italian], with no bullet lists and no double quotes inside the texts.
```

## 4. Good to know: currency, plugs, entry rules

In the app: open the trip, **Good to know → Fill in with ChatGPT or Claude**. By hand:

```
I am an Italian citizen living in London. I am travelling to [CITY] ([DATES]).
Passport(s) of the travellers: Italian.
Give me the practical facts an Italian traveller needs. For entry rules, documents, health and safety, follow what the Italian Foreign Ministry publishes on Viaggiare Sicuri (viaggiaresicuri.it) for this country.

Exact structure of the answer:
{"country_code":"XXX","practical":{"currency":"text","plugs":"text","visa":"text","language":"text","timezone":"text","emergency":"text","health":"text","phone":"text","tipping":"text","hours":"text","safety":"text","driving":"text"}}

Rules:
- Answer ONLY with one block of valid JSON: no text before or after, no comments, no trailing commas.
- One to three short sentences per item, concrete, with numbers where they help. No double quotes inside the texts.
- Write in [English or Italian]. If you are not sure of something, write "to be checked" rather than guessing.
```

`country_code` is the country's three-letter code; the app uses it to link straight to the country page on [Viaggiare Sicuri](https://www.viaggiaresicuri.it/), the Italian Foreign Ministry's site, which is the source to trust. Entry rules change: check that page before you travel.

## What the app does with the answer

- It reads only the JSON, so extra words around it do no harm.
- A cut-off answer, or two answers pasted one after the other, still imports: every complete place is kept, duplicates are merged.
- Places without coordinates are dropped; star ratings, durations and text lengths are brought within limits.
- All text is shown as plain text. `**bold**` is the only formatting kept.
- Bookings are never part of these prompts. Add them in the app under **Bookings**, where only the people on the trip can see them.
