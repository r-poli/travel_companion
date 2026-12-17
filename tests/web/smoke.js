/* Browser smoke test for the web app: opens the site in a headless Chromium, with tests/web/fake-supabase.js standing in
   for the database, and checks the main things a visitor and several signed-in people can do. It never touches your real data.

     npm i -D playwright && npx playwright install chromium     (once)
     node tests/web/smoke.js

   What the stand-in database holds at the start of each part is in tests/web/harness.js (seeds), and so are the
   questions asked inside the page (inPage). The logic tests (node --test tests/web/*.test.js) need nothing installed;
   the database rules are tested in tests/db: a check here shows what a page does, never who the database lets in. */
const assert = require('node:assert');
const H = require('./harness.js');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(process.env.PLAYWRIGHT_PATH || '/opt/npm-global/lib/node_modules/playwright').chromium; } catch (x) { console.error('Playwright is not installed: npm i -D playwright'); process.exit(2); } }

const seed = H.seeds.main, world = H.seeds.world;
const db = page => page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')));
const done = [];
const step = async (name, fn) => { await fn(); done.push(name); };
const A = 'a'.repeat(32), B = 'b'.repeat(32), XN = '<img src=x onerror=alert(1)>';
const trim = l => l.map(s => s.trim());
const texts = (page, sel) => page.locator(sel).allTextContents().then(trim);
const text = async (page, sel) => ((await page.textContent(sel)) || '').trim();
const local = (page, k) => page.evaluate(key => localStorage.getItem(key), k);
const rowOf = async (page, u) => (await db(page)).user_data.find(r => r.user_id === u);
const codes = async (page, u) => ((await db(page)).visited_countries || []).filter(r => r.owner === u).map(r => r.code).sort().join();
const signIn = async (page, email, pass) => { await page.fill('#accEmail', email); await page.fill('#accPass', pass); await page.click('#accForm button[type="submit"]'); };

(async () => {
  const { srv, base } = await H.serve(), browser = await chromium.launch();
  try {
    // ================= the first person (the admin): the Route planner, the Bucket list =================
    let o = await H.open(browser, base, { init: seed(0, 4), viewport: { width: 1200, height: 900 } }), page = o.page;
    const rows = () => page.locator('#list > li').count();
    const mine = () => rowOf(page, 'u-admin');
    await page.goto(base + '#routes'); await page.waitForTimeout(900);
    await step('Route planner lists destinations, with the wishlist kept in the account', async () => {
      assert.ok(await rows() > 50); assert.strictEqual(await page.textContent('#own-name'), 'owner@example.com');   // the foot names the account by its address
      assert.strictEqual(await text(page, '#next-tabs [aria-current="page"]'), 'Route planner');           // the admin's second sub-tab of Bucket list
      await page.fill('#f-q', 'lisbon'); assert.strictEqual(await page.inputValue('#list > li:first-child select.st'), 'w'); await page.fill('#f-q', '');
    });
    await step('Route planner: no nights control; each place is priced at its own shortest stay', async () => { assert.strictEqual(await page.locator('#f-nights').count(), 0); assert.match(await page.textContent('#summary'), /shortest stay recommended/); });
    await step('Route planner: no leaving date; the guide link carries the month and the destination', async () => {
      assert.strictEqual(await page.locator('#f-date').count(), 0);
      await page.fill('#f-q', 'lisbon'); assert.strictEqual(await rows(), 1); await page.click('#list > li:first-child summary');
      assert.match(await page.getAttribute('#list > li:first-child a[href^="guide/"]', 'href'), /days=\d+&month=\d+&dest=LIS/);
      await page.fill('#f-q', '');
    });
    await step('Route planner: the admin sees a price only where one is set; "cheapest first" puts those first', async () => {
      await page.selectOption('#f-sort', 'price'); assert.match(await page.textContent('#list > li:first-child .place b'), /^Lisbon$/); assert.match(await page.textContent('#list > li:first-child .m.price'), /£330.*3 nights: £60 tax \+ £270 stay/);
      assert.match(await page.textContent('#list > li:nth-child(2) .m.price'), /Price not set/); await page.selectOption('#f-sort', 'match');
    });
    await step('Route planner: sort and airport filter', async () => { await page.selectOption('#f-sort', 'flight'); const n = await rows(); await page.selectOption('#f-apt', 'C'); assert.ok(await rows() < n); await page.selectOption('#f-apt', ''); await page.selectOption('#f-sort', 'match'); });
    await step('Route planner: a status is saved to the person\'s own list', async () => { await page.fill('#f-q', 'madrid'); await page.selectOption('#list > li:first-child select.st', 'w'); await page.waitForTimeout(1100); assert.strictEqual((await mine()).plan.f.MAD, 'w'); await page.fill('#f-q', ''); });
    await step('Route planner: the admin can edit a destination and country figures', async () => {
      await page.click('#mg-routes summary'); await page.selectOption('#mg-pick', 'LIS'); await page.uncheck('[data-mo="0"]'); await page.fill('#md-t', '77'); await page.click('#md-save'); await page.waitForTimeout(300);
      const row = (await db(page)).site_data.find(r => r.key === 'routes'); assert.strictEqual(row.is_public, true); assert.strictEqual(row.data.edits.LIS.mo, '011111111111');
      assert.ok(!('t' in row.data.edits.LIS) && !('a' in row.data.edits.LIS), 'a price was written into the public row');      // the prices go to the private row only
      const pr = (await db(page)).site_data.find(r => r.key === 'prices'); assert.strictEqual(pr.is_public, false); assert.deepStrictEqual(pr.data.LIS, { a: 90, t: 77 });
      await page.click('#mg-countries summary'); await page.selectOption('#mc-pick', 'Malta'); await page.selectOption('#mc-l', '1'); await page.click('#mc-save'); await page.waitForTimeout(300);
      assert.strictEqual((await db(page)).site_data.find(r => r.key === 'countries').data.safety.Malta.l, 1);
    });
    await step('Bucket list: three sections and the lists of others; an entry with a country shows its figures; no flight time without a home city', async () => {
      await page.goto(base + '#map'); await page.waitForSelector('#mylist', { state: 'visible' }); await page.waitForTimeout(600);   // the view changes on the address change, a moment after it
      assert.deepStrictEqual(await texts(page, '#mylist h2'), ['Where to go', 'When to go', 'My bucket list', 'Shared with you']); assert.ok(await page.locator('#app').isHidden());   // the month map of version 3 is no longer shown
      assert.ok(await page.locator('#ml-form').isHidden()); await page.click('#ml-new'); await page.fill('#ml-text', 'See the northern lights'); await page.selectOption('#ml-country', 'Norway'); await page.click('#ml-add'); await page.waitForTimeout(400);
      const b = (await mine()).bucket[0]; assert.strictEqual(b.text, 'See the northern lights'); assert.strictEqual(b.country, 'Norway');
      assert.match(await page.textContent('#ml-list'), /Best months/); assert.ok(await page.locator('#ml-when .wrow').count() >= 2);
      assert.strictEqual(await page.locator('#ml-list > li[data-id]').count(), 1); assert.strictEqual(await page.locator('#ml-list h2, #ml-list section, #ml-list [data-group]').count(), 0);   // one list, no groups
      assert.ok(!/Flight from/.test(await page.textContent('#ml-list')), 'a flight time is shown to a person with no home city'); assert.ok(await page.locator('#ml-home a').isVisible());
      await page.click('#next-tabs a[data-tab="routes"]'); await page.waitForSelector('#view-routes', { state: 'visible' });
    });
    let wishLink, bucketLink;
    await step('Sharing: links to the wishlist and the bucket list', async () => {
      await page.click('#friends summary'); await page.click('[data-mk="wishlist"]'); await page.waitForTimeout(300); await page.click('[data-mk="bucket"]'); await page.waitForTimeout(300);
      wishLink = await page.inputValue('#sh-url-wishlist'); bucketLink = await page.inputValue('#sh-url-bucket'); assert.match(wishLink, /\?share=[0-9a-f]{32}$/); assert.notStrictEqual(wishLink, bucketLink);
    });
    assert.deepStrictEqual(o.errors, [], 'Bucket list: page errors');

    // ================= the first person: a trip, and a link to it =================
    const trip = async () => (await db(page)).trips.find(t => t.id === 'rome-test').data;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + 'guide/?trip=rome-test'); await page.waitForTimeout(1100);
    await step('Guide opens on today, with one row of tabs at the top and one bar at the bottom', async () => { assert.strictEqual(await page.locator('.nowcard').count(), 1); assert.strictEqual(await page.locator('#bbar').count(), 0); assert.ok(await page.locator('#tabs .tab').count() >= 5); assert.strictEqual(await page.locator('nav.tc-tabbar').count(), 1); });
    await step('Guide: every day has its own colour', async () => { const c = await page.evaluate(() => ['d1', 'd2', 'd3', 'd4'].map(k => getComputedStyle(document.documentElement).getPropertyValue('--d' + k).trim())); assert.strictEqual(new Set(c).size, 4); });
    await page.click('#tabs [data-v="itin"]'); await page.click('#useDraft'); await page.waitForTimeout(300); await page.locator('.ovc').nth(1).click(); await page.waitForTimeout(400);
    await step('Guide: stops have times and can be ticked off', async () => { assert.match(await page.locator('.card .when').first().textContent(), /^\d\d:\d\d–\d\d:\d\d$/); await page.locator('.card [data-act="done"]').first().click(); await page.waitForTimeout(150); assert.strictEqual(await page.locator('.card.is-done').count(), 1); });
    await step('Guide: a day can be edited', async () => { await page.click('#dayEdit'); await page.fill('#dTitle', 'Old Rome'); await page.locator('#dCols button').nth(3).click(); await page.click('#dOk'); await page.waitForTimeout(300); const d = (await trip()).days[1]; assert.strictEqual(d.title, 'Old Rome'); assert.match(d.color, /^#[0-9A-F]{6}$/i); });
    const more = async v => { await page.click(`#tabs [data-v="${v}"]`); await page.waitForTimeout(300); };   // every part of a trip is a tab in the one row
    await step('Guide: dates and length can be changed; closing days follow', async () => {
      await more('set'); await page.click('#sTrip');
      const d = new Date(); d.setDate(d.getDate() + 40); await page.fill('#tStart', d.toISOString().slice(0, 10)); await page.fill('#tDays', '9'); await page.click('#tOk'); await page.waitForTimeout(300);
      const T = await trip(); assert.strictEqual(T.days.length, 9); assert.strictEqual(T.days[0].date, d.toISOString().slice(0, 10));
      assert.deepStrictEqual(T.catalog.find(c => c.name === 'Borghese Gallery').closed, T.days.filter(x => new Date(x.date + 'T12:00').getDay() === 1).map(x => x.k));
    });
    await step('Guide: bookings have shortcuts', async () => { await page.click('#tabs [data-v="book"]'); assert.match(await page.locator('.tleg .sc').first().textContent(), /Copy code.*Navigate/); });
    await step('Guide: the currency converter works from a saved rate', async () => { await more('info'); await page.click('#fxGet'); await page.waitForTimeout(400); await page.fill('#fxA', '119'); assert.strictEqual(await page.inputValue('#fxB'), '100'); });
    let tripLink;
    await step('Guide: a link to the trip lets people plan together; the tick box makes it view only', async () => {
      await more('set'); await page.waitForTimeout(400); await page.click('#shMake'); await page.waitForTimeout(400); tripLink = await page.inputValue('#shUrl'); assert.match(tripLink, /\?share=[0-9a-f]{32}$/);
      let s = (await db(page)).shares.find(x => x.kind === 'trip'); assert.strictEqual(s.can_edit, true); assert.strictEqual(s.with_bookings, false);
      await page.uncheck('#shEdit'); await page.waitForTimeout(400); s = (await db(page)).shares.find(x => x.kind === 'trip'); assert.strictEqual(s.can_edit, false);
    });
    await step('Travel guides: each trip is a cover on the list; the cover opens the trip', async () => {
      await page.goto(base + 'guide/'); await page.waitForSelector('a.gd-cover[data-trip="rome-test"]', { state: 'visible' });
      assert.strictEqual(await text(page, 'header.tc-band h1'), 'Travel guides'); assert.strictEqual(await page.locator('a.gd-cover').count(), 1); assert.strictEqual(await text(page, 'a.gd-cover[data-trip="rome-test"] .gd-cover-title'), 'Rome');
      assert.strictEqual(await page.locator('#tabs .tab').count(), 0);                                // the list has no trip tabs
      await page.click('a.gd-cover[data-trip="rome-test"]'); await page.waitForSelector('#tabs .tab', { state: 'visible' }); assert.match(page.url(), /guide\/\?trip=rome-test/); assert.strictEqual(await text(page, 'header.tc-band h1'), 'Rome');
    });
    assert.deepStrictEqual(o.errors, [], 'Guide: page errors');

    // ================= a second person signs up and opens the links =================
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(base + '#routes'); await page.waitForTimeout(700); await page.click('#signout'); await page.waitForTimeout(900);
    await step('Signed out: the front page, no planner, and the device keeps nothing of the first person', async () => {
      assert.ok(await page.locator('#front').isVisible()); assert.ok(await page.locator('#next-tabs').isHidden()); assert.ok(await page.locator('#view-routes').isHidden());
      assert.strictEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => /^(tripdata:|trippriv:|srp-flags|tc-me|tc-bucket|tc-bpicks|tc-site-prices)/.test(k)).length), 0);
    });
    await page.goto(wishLink); await page.waitForTimeout(900);
    await step('A link opened without an account asks to sign up; a new account is created', async () => {
      await page.fill('#accName', 'Bea'); await page.fill('#accEmail', 'bea@example.com'); await page.fill('#accPass', 'a-long-password'); await page.click('#accForm button[type="submit"]'); await page.waitForTimeout(2500);
      assert.strictEqual((await db(page)).users.length, 2);
      await page.goto(base + '#routes'); await page.waitForTimeout(1200);          // a new account lands on its profile; the lists are under Bucket list
      assert.strictEqual(await page.textContent('#own-name'), 'bea@example.com');
    });
    await step('The second person sees the shared wishlist, and nothing else of the first person', async () => {
      assert.match(await page.textContent('#share-body'), /Owner’s wishlist/); assert.match(await page.textContent('#share-body'), /Top 10: 2/);   // Lisbon and Madrid; the places themselves are marked in the list
      assert.ok(await page.locator('#mg-routes').isHidden());                                         // not the admin: no managing of destinations
      // not the admin: Places in place of the Route planner. Cards with four buttons, and no price anywhere on the page.
      assert.strictEqual(await text(page, '#next-tabs a[data-tab="routes"]'), 'Places'); assert.ok(await page.locator('#f-nights').isHidden()); assert.ok(await page.locator('#yearplan').isHidden());
      assert.ok(!/£/.test(await page.innerText('#view-routes')), 'a price is shown to a person who is not the admin');
      await page.fill('#pl-q', 'lisbon'); assert.strictEqual(await page.locator('#list > li.pcard').count(), 1);
      assert.match(await page.textContent('#list .wchip.t'), /^Owner ★★★$/);                          // what the first person chose, as a small box on the place
      await page.click('#list .pmore summary'); assert.match(await page.textContent('#list .pmore'), /Highlights[\s\S]*Best time to visit[\s\S]*Weather through the year/);   // the full details, without prices
      assert.ok(!/£/.test(await page.innerText('#view-routes')), 'a price is shown in the details of a place');
      // no price or tax figure reaches a person who is not the admin: not in the page, not in the file of destinations, not from the database
      assert.ok(!/£|Price not set|Taxes|tax \+/.test(await page.innerText('body')), 'a price or a tax is on the page of a person who is not the admin');
      const file = await page.evaluate(() => fetch('data/destinations.js').then(r => r.text()));
      assert.ok(file.length > 20000 && !/"a":|"t":|£/.test(file), 'data/destinations.js carries a price or a tax');
      assert.deepStrictEqual(await page.evaluate(() => window.TC_DESTINATIONS.filter(d => 'a' in d || 't' in d).length), 0);
      assert.strictEqual(await local(page, 'tc-site-prices'), null);                                                             // the private row was not sent to this person
      assert.ok((await db(page)).site_data.some(r => r.key === 'prices' && r.is_public === false));                              // (it exists; the rules kept it back)
      assert.strictEqual(await page.getAttribute('#list [data-pl="w"]', 'aria-pressed'), 'false');   // their own list starts empty
      await page.click('#list [data-pl="w"]'); await page.waitForTimeout(1100);
      assert.strictEqual((await db(page)).user_data.find(r => r.user_id !== 'u-admin').plan.f.LIS, 'w');
      await page.reload(); await page.waitForTimeout(900); await page.click('#pl-show [data-v="w"]'); assert.strictEqual(await page.locator('#list > li.pcard').count(), 1);   // the choice survives a reload
      await page.click('#pl-show [data-v="all"]');
      await page.goto(base + 'guide/'); await page.waitForTimeout(900); assert.strictEqual(await page.locator('.ovc, a.gd-cover').count(), 0); assert.strictEqual(await page.locator('#firstTrip').count(), 1);   // no trips yet: the first person's is not visible
      assert.strictEqual(await page.locator('nav.tc-tabbar').count(), 1); assert.strictEqual(await text(page, 'nav.tc-tabbar [aria-current="page"]'), 'Travel guides');
    });
    await page.goto(bucketLink); await page.waitForTimeout(1500);
    await step('The bucket list link adds that list too, and the second person says what interests them', async () => {
      assert.match(await page.textContent('#share-body'), /Owner’s bucket list/);
      await page.goto(base + '#map'); await page.waitForTimeout(900); assert.match(await page.textContent('#ml-shared'), /Owner[\s\S]*northern lights/);
      await page.click('#ml-shared [data-v="i"]'); await page.waitForTimeout(1100);
      const d = await db(page), sh = d.shares.find(x => x.kind === 'bucket'), b = d.user_data.find(r => r.user_id !== 'u-admin').plan.b;
      assert.strictEqual(b[sh.id][d.user_data.find(r => r.user_id === 'u-admin').bucket[0].id], 'i');
      assert.strictEqual(d.user_data.find(r => r.user_id !== 'u-admin').plan.f.LIS, 'w');             // saving a pick keeps the person's own Top 10
      assert.strictEqual(await page.getAttribute('#ml-shared [data-v="i"]', 'aria-pressed'), 'true');
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(tripLink); await page.waitForTimeout(1600);
    await step('The trip link opens the trip to view only: no editing, no bookings, no trip settings', async () => {
      assert.match(page.url(), /guide\/\?trip=rome-test/); assert.match(await page.textContent('#crumb'), /from Owner, to view/);
      await page.click('#tabs [data-v="cat"]'); await page.waitForTimeout(200);
      assert.ok(await page.locator('.card').count() > 0); assert.strictEqual(await page.locator('.card [data-act="add"], .card [data-act="move"]:not([disabled])').count(), 0);
      await page.click('#tabs [data-v="itin"]'); await page.locator('.ovc').first().click(); await page.waitForTimeout(300); assert.strictEqual(await page.locator('.card [data-act="rm"], .card .grip, #dayEdit, #dayOpt').count(), 0);
      assert.strictEqual(await page.locator('#tabs [data-v="book"]').count(), 0); assert.strictEqual(await page.locator('#tabs [data-v="set"]').count(), 0);
    });
    assert.deepStrictEqual(o.errors, [], 'Second person: page errors');
    // the owner now allows editing and bookings (done here straight in the stand-in database, as the owner's two tick boxes would)
    await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('fake-db')), s = d.shares.find(x => x.kind === 'trip'); s.can_edit = true; s.with_bookings = true; localStorage.setItem('fake-db', JSON.stringify(d)); });
    await page.goto(base + 'guide/?trip=rome-test'); await page.waitForTimeout(1500);
    await step('With "edit" and "bookings" switched on, the second person can change the plan and read the bookings', async () => {
      assert.match(await page.textContent('#crumb'), /you can edit/);
      const before = JSON.stringify((await db(page)).trip_plans.find(p => p.trip_id === 'rome-test').days);
      await page.click('#tabs [data-v="cat"]'); await page.waitForTimeout(200); await page.locator('.card [data-act="move"]:not([disabled])').first().click(); await page.waitForTimeout(150); await page.locator('#sheetGrid button').last().click(); await page.waitForTimeout(700);
      assert.notStrictEqual(JSON.stringify((await db(page)).trip_plans.find(p => p.trip_id === 'rome-test').days), before);
      assert.strictEqual(await page.locator('#dayEdit').count(), 0);                                  // the plan and the places, not the trip itself
      await page.click('#tabs [data-v="book"]'); await page.waitForTimeout(200); assert.strictEqual(await page.locator('.tleg').count(), 1); assert.strictEqual(await page.locator('#addBook').count(), 0);
    });
    await page.goto(base + 'flights/'); await page.waitForTimeout(1000);
    await step('Flight log: under My profile, next to the profile and Countries; a log of their own', async () => {
      assert.strictEqual(await text(page, 'nav.tc-tabbar [aria-current="page"]'), 'My profile'); assert.deepStrictEqual(await texts(page, '#beenTabs a'), ['Profile', 'Flight log', 'Countries', 'Friends']); assert.strictEqual(await text(page, '#beenTabs [aria-current="page"]'), 'Flight log');
      await page.click('#addFlight'); await page.fill('#fFrom', 'LHR'); await page.waitForTimeout(150); await page.locator('#fFromS button').first().click(); await page.fill('#fTo', 'FCO'); await page.waitForTimeout(150); await page.locator('#fToS button').first().click(); await page.click('#fOk'); await page.waitForTimeout(500);
      const f = (await db(page)).flights; assert.strictEqual(f.length, 1); assert.notStrictEqual(f[0].owner, 'u-admin');
    });
    await step('Deleting the account removes that person and leaves the first person untouched', async () => {
      await page.click('#acctMe'); await page.fill('#accDel', 'DELETE'); await page.click('#accDelGo'); await page.waitForTimeout(1500);
      const d = await db(page); assert.deepStrictEqual(d.users.map(u => u.email), ['owner@example.com']); assert.strictEqual(d.flights.length, 0); assert.strictEqual(d.share_members.length, 0);
      assert.strictEqual(d.trips.length, 1); assert.strictEqual(d.user_data.find(r => r.user_id === 'u-admin').plan.f.LIS, 'w');
    });
    assert.deepStrictEqual(o.errors, [], 'Second person, later: page errors'); await o.ctx.close();

    // ================= 4.0: the swipe inside a trip (guide) =================
    // 4.0 itinerary swipe checks go here
    // Owner's trip "swipe-trip" has five places and one link with two people on it: Bea, and a person whose name is markup.
    // A trip has one link with one right, so "can edit" and "view only" are two seeds.
    const swRows = async (u, p) => ((await db(page)).trip_swipes || []).filter(r => (!u || r.user_id === u) && (!p || r.place_id === p));
    const notMine = async u => JSON.stringify(((await db(page)).trip_swipes || []).filter(r => r.user_id !== u));
    const openTrip = async opts => { o = await H.open(browser, base, { init: world(opts) }); page = o.page; await page.goto(base + 'guide/?trip=swipe-trip'); await page.waitForSelector('#tabs [data-v="cat"]'); await page.waitForTimeout(900); await page.click('#tabs [data-v="cat"]'); await page.waitForSelector('#swipeBtn'); };
    await openTrip({ as: 'u-b', trip: 'edit' });
    await step('Trip swipe: the button counts the places this person has not answered', async () => { assert.strictEqual(await page.textContent('#swipeBtn .tc-swipe-n'), '3'); });
    await step('Trip swipe: Want saves one answer of this person; Undo takes it back; the arrow keys answer too', async () => {
      const before = await notMine('u-b'); await page.click('#swipeBtn'); await page.waitForSelector('#view .tc-swipe-title');
      assert.strictEqual(await page.textContent('#view .tc-swipe-title'), 'Market <b>hall</b>');                // the first place not answered, its name as text
      await page.click('#view .tc-swipe-yes'); await page.waitForTimeout(900);
      let r = await swRows('u-b', 'p3'); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].answer, 'y'); assert.strictEqual(await notMine('u-b'), before);
      await page.click('#swUndo'); await page.waitForTimeout(900);
      assert.strictEqual((await swRows('u-b', 'p3')).length, 0); assert.strictEqual(await page.textContent('#view .tc-swipe-title'), 'Market <b>hall</b>');
      await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(1000); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(1000);
      r = await swRows('u-b'); assert.strictEqual(r.find(x => x.place_id === 'p3').answer, 'n'); assert.strictEqual(r.find(x => x.place_id === 'p4').answer, 'y'); assert.strictEqual(await notMine('u-b'), before);
    });
    let matches;
    await step('Trip swipe: "Everyone wants these" is what TCLib.tripSwipes says; a name with markup is text', async () => {
      await page.click('#view [data-sw="res"]'); await page.waitForTimeout(500);
      const m = await page.evaluate(H.inPage.matches); matches = m.want; assert.ok(m.want.length > 0); assert.deepStrictEqual(m.shown, m.want);
      assert.strictEqual(await page.locator('#view img').count(), 0); assert.ok((await page.textContent('#view')).includes(XN));
    });
    await step('Trip swipe: with the right to edit, a match can be added to a day', async () => {
      await page.locator('#view [data-swadd]').first().click(); await page.waitForTimeout(400); await page.locator('#sheetGrid button').nth(1).click(); await page.waitForTimeout(1200);
      const p = ((await db(page)).trip_plans || []).find(x => x.trip_id === 'swipe-trip'); assert.ok(p && JSON.stringify(p.days).includes('"' + matches[0] + '"'), 'the place is not in the plan');
    });
    await step('Trip swipe: signing out removes the answers kept on this device', async () => {
      const kept = () => page.evaluate(() => Object.keys(localStorage).filter(k => /^trip(data|dirty):swipes:/.test(k)).length);
      assert.ok(await kept() > 0, 'no copy of the answers was on the device, so the check below would show nothing');
      await page.setViewportSize({ width: 1200, height: 900 }); await page.goto(base + '#map'); await page.waitForTimeout(900); await page.click('#signout'); await page.waitForTimeout(1200);
      assert.strictEqual(await kept(), 0);
    });
    assert.deepStrictEqual(o.errors, [], 'Trip swipe: page errors'); await o.ctx.close();
    await openTrip({ as: 'u-b', trip: 'view' });
    await step('Trip swipe, view only: the answer is saved, nothing can be added to the plan', async () => {
      const plans = JSON.stringify((await db(page)).trip_plans);
      await page.click('#swipeBtn'); await page.waitForSelector('#view .tc-swipe-yes'); await page.click('#view .tc-swipe-yes'); await page.waitForTimeout(900);
      const r = await swRows('u-b', 'p3'); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].answer, 'y');
      await page.click('#view [data-sw="res"]'); await page.waitForTimeout(500);
      assert.ok(await page.locator('#view .tc-swipe-res li[data-id]').count() > 0); assert.strictEqual(await page.locator('#view [data-swadd]').count(), 0); assert.strictEqual(JSON.stringify((await db(page)).trip_plans), plans);
    });
    assert.deepStrictEqual(o.errors, [], 'Trip swipe, view only: page errors'); await o.ctx.close();
    await openTrip({ as: 'u-admin', trip: 'edit' });
    await step('Trip swipe: when the owner deletes a place, its answers and its card go', async () => {
      assert.strictEqual((await swRows(null, 'p4')).length, 1);
      await page.click('.card[data-id="p4"] [data-act="more"]'); await page.waitForTimeout(300); await page.click('.card[data-id="p4"] [data-act="edit"]'); await page.waitForTimeout(400); await page.click('#pDel'); await page.waitForTimeout(1500);   // the harness answers "OK" to the question
      assert.strictEqual((await swRows(null, 'p4')).length, 0); assert.ok(!(await db(page)).trips[0].data.catalog.some(c => c.id === 'p4'));
      await page.click('#swipeBtn'); await page.waitForSelector('#view .tc-swipe-title');
      assert.strictEqual(await page.textContent('#view .tc-swipe-title'), 'Pasta class'); assert.strictEqual(await page.locator('#view .tc-swipe-card[data-id="p4"]').count(), 0);
    });
    assert.deepStrictEqual(o.errors, [], 'Trip swipe, owner: page errors'); await o.ctx.close();
    await openTrip({ as: 'u-b', trip: 'edit', missing: ['trip_swipes'] });
    await step('Trip swipe on a database without the 4.0 update: one sentence, no cards', async () => {
      await page.click('#swipeBtn'); await page.waitForSelector('#view .tc-swipe-note');
      assert.match(await page.textContent('#view .tc-swipe-note'), /needs the 4\.0 update/); assert.strictEqual(await page.locator('#view .tc-swipe-card').count(), 0);
    });
    await o.ctx.close();

    // ================= 4.0: a visitor =================
    o = await H.open(browser, base, { init: world({}) }); page = o.page;
    await page.goto(base); await page.waitForSelector('#front .tc-tapmap-svg'); await page.waitForTimeout(600);
    await step('Visitor: one bar (My profile, Bucket list, Travel guides), none of the old bars, the front page and not the list', async () => {
      assert.strictEqual(await page.locator('nav.tc-tabbar').count(), 1); assert.deepStrictEqual(await texts(page, 'nav.tc-tabbar a'), ['My profile', 'Bucket list', 'Travel guides']);
      assert.strictEqual(await page.locator('.suite, #suite, #tab-map, #tab-routes, #bbar').count(), 0); assert.ok(await page.locator('#next-tabs').isHidden());
      assert.ok(await page.locator('#front').isVisible()); assert.ok(await page.locator('#mylist').isHidden()); assert.match(await page.textContent('#h-new'), /Keep this: create a free account/);
    });
    await step('Visitor: two countries are counted and kept on this device; nothing is written to the database', async () => {
      const before = JSON.stringify(await db(page));
      await page.dispatchEvent('#front path[data-code="PT"]', 'click'); await page.dispatchEvent('#front path[data-code="GB"]', 'click'); await page.waitForTimeout(200);   // a country's shape, not the middle of its box
      assert.strictEqual(await page.textContent('#front .tc-tapmap-count'), '2 countries · 1 continent'); assert.strictEqual(await local(page, 'tc-visitor'), '["GB","PT"]'); assert.strictEqual(JSON.stringify(await db(page)), before);
    });
    await step('Visitor at an address with a # (#map): still the front page', async () => { await page.goto(base + '#map'); await page.waitForTimeout(500); assert.ok(await page.locator('#front').isVisible()); assert.ok(await page.locator('#mylist').isHidden()); assert.ok(await page.locator('#next-tabs').isHidden()); });
    await step('The privacy page has the bar too', async () => { await page.goto(base + 'privacy.html'); await page.waitForTimeout(700); assert.strictEqual(await page.locator('nav.tc-tabbar').count(), 1); assert.strictEqual(await page.locator('nav.tc-tabbar a').count(), 3); });
    await step('Visitor signs in: lands on the profile; the ticks are in the account once; a reload adds nothing', async () => {
      await page.goto(base); await page.waitForSelector('#h-open');
      const gb = (await db(page)).visited_countries.find(r => r.owner === 'u-admin' && r.code === 'GB').created_at;      // Owner already has GB, FR, IT, JP, US
      await page.click('#h-open'); await signIn(page, 'owner@example.com', 'right-password'); await page.waitForURL(/\/profile\/$/); await page.waitForTimeout(2500);
      assert.strictEqual(await codes(page, 'u-admin'), 'FR,GB,IT,JP,PT,US'); assert.strictEqual((await db(page)).visited_countries.find(r => r.owner === 'u-admin' && r.code === 'GB').created_at, gb);
      assert.strictEqual(await codes(page, 'u-b'), 'ES'); assert.strictEqual(await local(page, 'tc-visitor'), null);
      const n = (await db(page)).visited_countries.length; await page.reload(); await page.waitForTimeout(2500); assert.strictEqual((await db(page)).visited_countries.length, n);
    });
    assert.deepStrictEqual(o.errors, [], 'Visitor: page errors'); await o.ctx.close();

    // ================= 4.0: the Bucket list for a signed-in person =================
    o = await H.open(browser, base, { init: world({ as: 'u-admin', shb: true }) }); page = o.page;       // Bea sent Owner the link to her bucket list
    await page.goto(base);
    await step('Signed in, the front address leads to the profile', async () => { await page.waitForURL(/\/profile\/$/); });
    await page.goto(base + '#map'); await page.waitForSelector('#ml-list > li[data-id]'); await page.waitForTimeout(900);
    await step('Bucket list: current in the bar and in the tabs; one list without groups; the best months are kept on the device', async () => {
      assert.strictEqual(await page.locator('nav.tc-tabbar').count(), 1); assert.strictEqual(await text(page, 'nav.tc-tabbar [aria-current="page"]'), 'Bucket list');
      assert.deepStrictEqual(await texts(page, '#next-tabs a'), ['Bucket list', 'Route planner']); assert.strictEqual(await text(page, '#next-tabs [aria-current="page"]'), 'Bucket list');
      assert.deepStrictEqual(await texts(page, '#mylist h2'), ['Where to go', 'When to go', 'My bucket list', 'Shared with you']);
      const ids = (await mine()).bucket.map(x => x.id).sort(), shown = await page.locator('#ml-list > li[data-id]').evaluateAll(l => l.map(e => e.getAttribute('data-id')).sort());
      assert.strictEqual(ids.length, 2); assert.deepStrictEqual(shown, ids); assert.strictEqual(await page.locator('#ml-list h2, #ml-list section, #ml-list [data-group]').count(), 0);
      const best = JSON.parse(await local(page, 'tc-best') || '{}');                                                      // localStorage['tc-best']: the best months of each entry
      assert.strictEqual(best.a1, '111100000011'); assert.ok(Object.keys(best).every(k => ids.includes(k) && /^[01]{12}$/.test(best[k])), JSON.stringify(best));
    });
    await step('Bucket list without a home city: no "London", no flight time, one link to set it', async () => {
      const t = await page.innerText('body'); assert.ok(!/London/.test(t) && !/Flight from|about \d+h/.test(t), 'a home city or a flight time is shown');
      assert.ok(await page.locator('#ml-home a').isVisible()); assert.strictEqual(await page.textContent('#ml-home a'), 'Set your home city'); assert.strictEqual(await page.getAttribute('#ml-home a', 'href'), 'profile/');
    });
    await step('Old addresses (#month, #swipe, #when) open the Bucket list; nothing is left of By month or the swipe', async () => {
      for (const h of ['#month', '#swipe', '#when']) {
        await page.goto(base + h); await page.waitForFunction(x => location.hash === x, h); await page.waitForTimeout(300);
        assert.ok(await page.locator('#mylist').isVisible(), h); assert.ok(await page.locator('#app').isHidden(), h); assert.strictEqual(await text(page, '#next-tabs [aria-current="page"]'), 'Bucket list');
      }
      assert.strictEqual(await page.locator('#swipe, .tc-swipe-card, #next-tabs a[data-tab="swipe"], #next-tabs a[data-tab="month"]').count(), 0);
      await page.goto(base + '#map'); await page.waitForFunction(() => location.hash === '#map'); await page.waitForTimeout(300);
    });
    await step('Shared with you: "Add to my list" copies one entry without the other person\'s note; a title with markup is text', async () => {
      assert.strictEqual(await page.locator('#ml-shared section.mlshare').count(), 1); assert.match(await text(page, '#ml-shared .mlshname'), /^Bea/);
      assert.strictEqual(await page.locator('#ml-shared img').count(), 0); assert.ok((await page.textContent('#ml-shared')).includes('<img src=x onerror=alert(2)>'));
      const n0 = (await mine()).bucket.length; await page.click('#ml-shared [data-copy="b1"]'); await page.waitForTimeout(800);
      const r = await mine(), added = r.bucket[r.bucket.length - 1];
      assert.strictEqual(r.bucket.length, n0 + 1); assert.strictEqual(added.text, 'Japan in cherry blossom'); assert.deepStrictEqual(added.both, ['Bea']); assert.ok(!('note' in added) && !JSON.stringify(r.bucket).includes('SECRET'), 'the other person\'s note was copied');
      assert.match(await page.textContent('#ml-shmsg'), /Added to your list/); assert.strictEqual(await page.locator('#ml-shared [data-copy="b1"]').count(), 0);
      assert.strictEqual(await page.locator('#ml-shared .mlhave').count(), 2);                          // "On your list": this one, and Rome, which Owner had already
      assert.strictEqual((await rowOf(page, 'u-b')).bucket.length, 4);                                // the other person's list is untouched
    });
    await step('Bucket list: "Plan this trip" hands the entry to the guide', async () => {
      assert.match(await page.getAttribute('#ml-list a[data-plan="a1"]', 'href'), /guide\/\?/);
      await page.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a[data-plan]')) e.preventDefault(); }));   // stay on the page, to read what was written
      await page.click('#ml-list a[data-plan="a1"]'); await page.waitForTimeout(200);
      const nt = JSON.parse(await page.evaluate(() => sessionStorage.getItem('tc-newtrip'))); assert.ok(nt); assert.strictEqual(nt.id, 'a1');
    });
    await step('Bucket list with a home city: "Flight from London", and no link to set it', async () => {
      await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('fake-db')); d.user_data.find(r => r.user_id === 'u-admin').settings = { home: 'LHR', home_name: 'London', home_lat: 51.4706, home_lon: -0.4619 }; localStorage.setItem('fake-db', JSON.stringify(d)); });   // as the profile page saves it
      await page.reload(); await page.waitForSelector('#ml-list > li[data-id]'); await page.waitForTimeout(900);                      // the address is still #map
      const t = await page.textContent('#ml-list'); assert.match(t, /Flight from London/); assert.match(t, /about \d+h/); assert.ok(await page.locator('#ml-home').isHidden());
    });
    assert.deepStrictEqual(o.errors, [], 'Bucket list, signed in: page errors'); await o.ctx.close();

    o = await H.open(browser, base, { init: world({ as: 'u-admin', fr: ['b', 'c'] }) }); page = o.page;   // two friends: Bea lets friends see her bucket list, Cy does not
    await page.goto(base + '#map'); await page.waitForSelector('#ml-shared section.mlshare'); await page.waitForTimeout(600);
    await step('Shared with you: a friend who shares is there, without notes; a friend who does not share is not', async () => {
      assert.strictEqual(await page.locator('#ml-shared section.mlshare').count(), 1); assert.match(await text(page, '#ml-shared .mlshname'), /^Bea\s*A friend$/);
      assert.strictEqual(await page.locator('#ml-shared [data-copy]').count(), 3); assert.strictEqual(await page.locator('#ml-shared [data-v="i"]').count(), 0);   // Rome is on Owner's list already
      const html = await page.content(); assert.ok(!html.includes('SECRET-NOTE'), 'a note of the friend is in the page'); assert.ok(!html.includes('CY-PRIVATE'), 'the list of a friend who does not share is in the page');
    });
    assert.deepStrictEqual(o.errors, [], 'Bucket list, friends: page errors'); await o.ctx.close();


    o = await H.open(browser, base, { init: world({ as: 'u-c' }) }); page = o.page;                       // Cy: no link from the admin
    await page.goto(base + '#map'); await page.waitForSelector('#next-tabs a'); await page.waitForTimeout(900);
    await step('A person outside the admin\'s circle: one sub-tab; #routes opens the bucket list; no planner rows, no price', async () => {
      assert.deepStrictEqual(await texts(page, '#next-tabs a'), ['Bucket list']); assert.strictEqual(await text(page, '#ml-shared .mlquiet a[href="profile/#friends"]'), 'Invite a friend');   // nothing is shared with Cy
      await page.goto(base + '#routes'); await page.waitForTimeout(800);
      assert.ok(await page.locator('#mylist').isVisible()); assert.ok(await page.locator('#view-routes').isHidden()); assert.strictEqual(await page.locator('#list > li').count(), 0);
      assert.ok(!/£|Price not set|Taxes|tax \+/.test(await page.innerText('body')), 'a price or a tax is on the page');
    });
    assert.deepStrictEqual(o.errors, [], 'Outside the circle: page errors'); await o.ctx.close();
    o = await H.open(browser, base, { init: world({ as: 'u-b', circle: true }) }); page = o.page;         // Bea opened the admin's wishlist link
    await page.goto(base + '#map'); await page.waitForSelector('#next-tabs a'); await page.waitForTimeout(900);
    await step('A person in the admin\'s circle: a Places sub-tab, with cards and no price', async () => {
      assert.deepStrictEqual(await texts(page, '#next-tabs a'), ['Bucket list', 'Places']);
      await page.click('#next-tabs a[data-tab="routes"]'); await page.waitForSelector('#view-routes', { state: 'visible' }); await page.waitForTimeout(900);
      assert.ok(await page.locator('#list > li.pcard').count() > 50); assert.strictEqual(await page.locator('#list > li:not(.pcard)').count(), 0); assert.ok(!/£/.test(await page.innerText('#view-routes')));
    });
    assert.deepStrictEqual(o.errors, [], 'In the circle: page errors'); await o.ctx.close();

    // ================= 4.0: My profile =================
    o = await H.open(browser, base, { init: world({ as: 'u-admin', obj: true, home: true }) }); page = o.page;
    await page.goto(base + 'profile/'); await page.waitForSelector('#totals b[data-n]'); await page.waitForTimeout(900);
    const objs = async () => (await rowOf(page, 'u-admin')).objectives || [];
    await step('Profile: My profile is current; four tabs; totals and the objective bar are what TCLib works out; milestones; no "Next up"', async () => {
      assert.strictEqual(await text(page, 'nav.tc-tabbar [aria-current="page"]'), 'My profile'); assert.deepStrictEqual(await texts(page, '#subtabs a'), ['Profile', 'Flight log', 'Countries', 'Friends']); assert.strictEqual(await text(page, '#subtabs [aria-current="page"]'), 'Profile');
      const p = await page.evaluate(H.inPage.profile, 'u-admin');
      assert.strictEqual(p.totals.shown.length, 3); assert.deepStrictEqual(p.totals.shown, p.totals.want); assert.strictEqual(p.totals.want[0], 5);
      assert.ok(p.objective, 'no objective bar'); assert.deepStrictEqual(p.objective.shown, p.objective.want);             // [--p, "5 of 40"]
      assert.deepStrictEqual(await page.locator('#milestones [data-ms]').evaluateAll(l => l.map(e => e.getAttribute('data-ms'))), ['longest', 'first', 'route', 'far', 'year']);   // a home city is set: "Furthest from home" is one of them
      assert.strictEqual(await page.locator('#nextup, #nuFlight, #planBtn').count(), 0); assert.strictEqual(await page.evaluate(() => window.TCProfile.summary().next), null);
    });
    await step('Profile: four stamps on the page, one per visited country behind "See all"', async () => {
      assert.strictEqual(await page.locator('#stamps .tc-stamp').count(), 4); await page.click('#stampsAll'); await page.waitForTimeout(300);
      assert.strictEqual(await page.locator('#allStamps .tc-stamp').count(), 5); await page.click('#sX'); await page.waitForTimeout(200);
    });
    await step('Profile: an objective can be added, changed and removed; the sixth is refused', async () => {
      await page.click('#objEdit'); await page.waitForSelector('#oForm');
      await page.selectOption('#oType', 'flights'); await page.fill('#oTarget', '10'); await page.click('#oSave'); await page.waitForTimeout(500);
      const a = await objs(); assert.strictEqual(a.length, 3); assert.strictEqual(a[2].type, 'flights'); assert.strictEqual(a[2].target, 10);
      await page.click(`[data-oedit="${a[2].id}"]`); await page.waitForTimeout(300); await page.fill('#oTarget', '20'); await page.click('#oSave'); await page.waitForTimeout(500);
      let b = await objs(); assert.strictEqual(b.length, 3); assert.strictEqual(b[2].target, 20); assert.strictEqual(b[2].id, a[2].id);
      await page.click(`[data-orm="${a[2].id}"]`); await page.waitForTimeout(500); assert.strictEqual((await objs()).length, 2);
      await page.selectOption('#oType', 'continents'); await page.click('#oSave'); await page.waitForTimeout(500);
      await page.selectOption('#oType', 'bucket'); await page.fill('#oIn', '2027'); await page.fill('#oTarget', '5'); await page.click('#oSave'); await page.waitForTimeout(500);
      await page.selectOption('#oType', 'countries'); await page.fill('#oTarget', '60'); await page.selectOption('#oMonth', '06'); await page.fill('#oYear', '2035'); await page.click('#oSave'); await page.waitForTimeout(500);
      assert.strictEqual((await objs()).length, 5); assert.strictEqual(await page.locator('#oForm').count(), 0); assert.match(await page.textContent('#oFull'), /five objectives, the most/);
      await page.keyboard.press('Escape'); await page.waitForTimeout(300); assert.ok(await page.locator('#modal').isHidden());
    });
    await step('Share: a 1080 by 1920 picture made on the device, with the name only when ticked; Escape closes', async () => {
      let asked = 0; const count = r => { if (/^https?:/.test(r.url())) asked++; }; page.on('request', count);
      await page.click('#shareBtn'); await page.waitForSelector('canvas.tcs-pic'); await page.waitForTimeout(1800);
      page.off('request', count); assert.strictEqual(asked, 0, 'the picture asked the network for something');
      assert.deepStrictEqual(await page.evaluate(() => { const c = document.querySelector('canvas.tcs-pic'); return [c.width, c.height]; }), [1080, 1920]);
      assert.ok(await page.evaluate(() => new Promise(res => document.querySelector('canvas.tcs-pic').toBlob(b => res(b ? b.size : 0), 'image/png'))) > 20000, 'the PNG is 20 KB or less');
      assert.strictEqual(await page.isChecked('#tcs-name'), false); assert.match(await page.textContent('#tcs-save'), /Save picture/);
      const said = await page.evaluate(() => [false, true].map(n => window.TCShare.draw(document.createElement('canvas'), 'map', window.TCProfile.data(), { showName: n }).texts.join(' | ')));
      assert.ok(!said[0].includes('Owner'), 'the name is on the picture without the tick'); assert.ok(said[1].includes('Owner'));
      await page.keyboard.press('Escape'); await page.waitForTimeout(300); assert.strictEqual(await page.locator('.tcs-panel:visible').count(), 0);
    });
    await step('Signing out wipes what this device kept of the person', async () => {
      await page.evaluate(b => { ['tc-stamps-seen', 'tc-best', 'tc-places', 'tc-visitor', 'tc-site-prices'].forEach(k => { if (localStorage.getItem(k) === null) localStorage.setItem(k, '[]'); }); sessionStorage.setItem('tc-friend', b); }, B);
      assert.notStrictEqual(await local(page, 'tc-profile'), null);
      await page.click('#acctOut'); await page.waitForTimeout(1500);
      assert.deepStrictEqual(await page.evaluate(() => ['tc-profile', 'tc-stamps-seen', 'tc-best', 'tc-places', 'tc-visitor', 'tc-site-prices'].filter(k => localStorage.getItem(k) !== null)), []);
      assert.strictEqual(await page.evaluate(() => sessionStorage.getItem('tc-friend')), null); assert.strictEqual(await local(page, 'fake-session'), null);
    });
    assert.deepStrictEqual(o.errors, [], 'Profile: page errors'); await o.ctx.close();

    o = await H.open(browser, base, { init: world({ as: 'u-admin', name: '<b>x</b>' }) }); page = o.page;
    await page.goto(base + 'profile/'); await page.waitForSelector('#totals b[data-n]'); await page.waitForTimeout(600);
    await step('Profile: a name with markup is text; without a home city no milestone is measured from home', async () => {
      assert.strictEqual(await page.textContent('#who'), '<b>x</b>'); assert.strictEqual(await page.locator('#who b').count(), 0);
      assert.strictEqual(await page.locator('#milestones [data-ms]').count(), 4); assert.strictEqual(await page.locator('#milestones [data-ms="far"]').count(), 0);
    });
    assert.deepStrictEqual(o.errors, [], 'Profile, markup name: page errors'); await o.ctx.close();
    o = await H.open(browser, base, { init: world({ as: 'u-n' }) }); page = o.page;                       // Nell has nothing yet
    await page.goto(base + 'profile/'); await page.waitForSelector('#startMap path[data-code="IT"]'); await page.waitForTimeout(600);
    await step('Profile of a person with nothing yet: the tap map, and a tap adds a visited country', async () => {
      assert.strictEqual(await page.locator('#totals').count(), 0);
      await page.dispatchEvent('#startMap path[data-code="IT"]', 'click'); await page.waitForTimeout(500);
      assert.deepStrictEqual((await db(page)).visited_countries.filter(r => r.owner === 'u-n').map(r => r.code), ['IT']);
    });
    assert.deepStrictEqual(o.errors, [], 'Profile, empty: page errors'); await o.ctx.close();
    o = await H.open(browser, base, { init: world({}) }); page = o.page;
    await page.goto(base + 'profile/'); await page.waitForSelector('#signIn');
    await step('Profile, signed out: a sign-in card and nothing about any person', async () => {
      assert.strictEqual(await page.locator('#totals, #who').count(), 0); assert.ok(!/Owner|Patagonia|example\.com/.test(await page.textContent('body')));
    });
    assert.deepStrictEqual(o.errors, [], 'Profile, signed out: page errors'); await o.ctx.close();

    // ================= 4.0.1: the flight log (Log and Stats) and Countries, tabs of My profile =================
    o = await H.open(browser, base, { init: world({ as: 'u-admin', home: true }) }); page = o.page;
    await page.goto(base + 'flights/#countries'); await page.waitForSelector('#ccFigures', { state: 'visible' }); await page.waitForTimeout(600);
    await step('Countries: a tab of My profile, at flights/#countries', async () => {
      assert.strictEqual(await text(page, 'nav.tc-tabbar [aria-current="page"]'), 'My profile'); assert.deepStrictEqual(await texts(page, '#beenTabs a'), ['Profile', 'Flight log', 'Countries', 'Friends']); assert.strictEqual(await text(page, '#beenTabs [aria-current="page"]'), 'Countries');
      assert.ok(await page.locator('#tabs').isHidden()); assert.strictEqual(await page.locator('#flist').count(), 0);
    });
    await step('Flight log: Log and Stats, and nothing else', async () => {
      await page.click('#beenTabs a[data-tab="flights"]'); await page.waitForSelector('#flist', { state: 'visible' });   // the view changes on the address change, a moment after the click
      assert.strictEqual(await text(page, '#beenTabs [aria-current="page"]'), 'Flight log'); assert.deepStrictEqual(await texts(page, '#tabs a'), ['Log', 'Stats']); assert.strictEqual(await text(page, '#tabs [aria-current="page"]'), 'Log'); assert.strictEqual(await page.locator('#ccFigures').count(), 0);
      await page.click('#tabs a[data-v="stats"]'); await page.waitForSelector('#stTotals', { state: 'visible' }); assert.strictEqual(await text(page, '#tabs [aria-current="page"]'), 'Stats'); assert.strictEqual(await page.locator('#flist').count(), 0);
    });
    await step('Flight log: the old addresses (#map, #milestones, #complete) open the Log', async () => {
      for (const h of ['#map', '#milestones', '#complete']) {                                           // each time from Stats, so the Log has to be drawn again
        await page.goto(base + 'flights/' + h); await page.waitForSelector('#flist', { state: 'visible' }); assert.strictEqual(await text(page, '#tabs [aria-current="page"]'), 'Log');
        await page.click('#tabs a[data-v="stats"]'); await page.waitForSelector('#stTotals', { state: 'visible' });
      }
    });
    assert.deepStrictEqual(o.errors, [], 'Flight log and Countries: page errors'); await o.ctx.close();

    // ================= 4.0: friends =================
    o = await H.open(browser, base, { init: world({ as: 'u-admin', fr: ['b', 'c', 'x', 'n'], home: true, obj: true }) }); page = o.page;
    await page.goto(base + 'profile/#friends'); await page.waitForSelector('#frList .tc-fr-row'); await page.waitForTimeout(600);
    const ships = async () => (await db(page)).friendships || [];
    const friendRow = n => page.locator('#frList .tc-fr-row', { hasText: n }).first();
    await step('Friends: the sub-tab, the list, and the invite link with the token after the #', async () => {
      assert.ok(await page.locator('#friends').isVisible()); assert.strictEqual(await text(page, '#subtabs a[aria-current="page"]'), 'Friends'); assert.strictEqual(await page.locator('#frList .tc-fr-row').count(), 4);
      assert.strictEqual(await page.inputValue('#frLink'), base + 'profile/#friend=' + A);
      assert.match(await friendRow('Nell').textContent(), /No totals yet/);                                             // a friend who has not opened their profile yet
      assert.strictEqual(await page.locator('#friends img').count(), 0); assert.ok((await page.textContent('#friends')).includes(XN));   // a name that is markup is text
    });
    await step('Friends board: the order is TCLib.rankBoard for every key, with one row marked "You"', async () => {
      for (const per of ['all', 'year']) {
        await page.click('#frP-' + per); await page.waitForTimeout(80);
        for (const key of ['countries', 'continents', 'flights', 'km']) {
          await page.click('#frK-' + key); await page.waitForTimeout(80);
          const k = key + (per === 'year' ? '_year' : ''), r = await page.evaluate(H.inPage.board, k);
          assert.strictEqual(r.key, k); assert.ok(r.shown.length >= 4); assert.deepStrictEqual(r.shown, r.want);
        }
      }
      assert.strictEqual(await page.locator('#frBoard .tc-fr-you').count(), 1); assert.match(await page.textContent('#frBoard li.me'), /Owner/);
    });
    await step('A friend who shares: the list without its notes; "Add to my list" copies one entry, marked as wanted by both', async () => {
      await friendRow('Bea').click(); await page.waitForSelector('#frBucket li');
      assert.strictEqual(await page.textContent('#frWho'), 'Bea'); assert.strictEqual(await page.locator('#frBucket li').count(), 4); assert.ok(!(await page.content()).includes('SECRET-NOTE'), 'a note of the friend is in the page');
      const n0 = (await rowOf(page, 'u-admin')).bucket.length; await page.click('#frAdd-0'); await page.waitForTimeout(600);
      const b = (await rowOf(page, 'u-admin')).bucket, e = b[b.length - 1];
      assert.strictEqual(b.length, n0 + 1); assert.strictEqual(e.text, 'Japan in cherry blossom'); assert.deepStrictEqual(e.both, ['Bea']); assert.ok(!('note' in e)); assert.strictEqual((await rowOf(page, 'u-b')).bucket.length, 4);
      await page.click('#frBack'); await page.waitForSelector('#frList .tc-fr-row');
    });
    await step('A friend who does not share: no bucket list on the page', async () => {
      await friendRow('Cy').click(); await page.waitForTimeout(800);
      assert.strictEqual(await page.textContent('#frWho'), 'Cy'); assert.strictEqual(await page.locator('#frBucket').count(), 0); assert.ok(!(await page.content()).includes('CY-PRIVATE'));
      await page.click('#frBack'); await page.waitForSelector('#frList .tc-fr-row');
    });
    await step('Friends: the switch for the bucket list keeps the home city; "Make a new link" keeps the friends', async () => {
      await page.dispatchEvent('#frShareBox', 'click'); await page.waitForTimeout(400);
      const s = (await rowOf(page, 'u-admin')).settings; assert.strictEqual(s.share_bucket, true); assert.strictEqual(s.home, 'LHR'); assert.strictEqual(s.home_name, 'London');
      await page.waitForTimeout(2800);                                                                                 // the page reads its settings again
      const n = (await ships()).length; await page.click('#frMore summary'); await page.click('#frReset'); await page.waitForTimeout(700);
      const tok = (await db(page)).friend_links.find(l => l.owner === 'u-admin').token;
      assert.notStrictEqual(tok, A); assert.strictEqual(await page.inputValue('#frLink'), base + 'profile/#friend=' + tok); assert.strictEqual((await ships()).length, n);
    });
    await step('Remove friend: asks first, ends the friendship, deletes nothing else', async () => {
      const n = (await ships()).length; await friendRow('Bea').click(); await page.waitForSelector('#frMoreF summary'); await page.click('#frMoreF summary'); await page.click('#frEnd'); await page.waitForSelector('#frGo');
      assert.match(await page.textContent('#modalTitle'), /Remove Bea as a friend\?/); await page.click('#frGo'); await page.waitForTimeout(900);
      const s = await ships(); assert.strictEqual(s.length, n - 1); assert.ok(!s.some(f => f.a === 'u-b' || f.b === 'u-b'));
      assert.strictEqual((await db(page)).users.length, 5); assert.strictEqual((await rowOf(page, 'u-b')).bucket.length, 4);
    });
    assert.deepStrictEqual(o.errors, [], 'Friends: page errors or a blocked script'); await o.ctx.close();

    o = await H.open(browser, base, { init: world({ as: 'u-admin' }) }); page = o.page;
    await page.goto(base + 'profile/#friend=' + B); await page.waitForSelector('#frYes');
    await step('A friend link: a question with the friend\'s name; Accept makes one friendship', async () => {
      assert.strictEqual(await page.textContent('#modalTitle'), 'Bea invited you to be friends'); assert.ok(!page.url().includes(B), 'the token stayed in the address'); assert.strictEqual((await ships()).length, 0);
      await page.click('#frYes'); await page.waitForTimeout(1000);
      const s = await ships(); assert.strictEqual(s.length, 1); assert.strictEqual(s[0].a, 'u-admin'); assert.strictEqual(s[0].b, 'u-b'); assert.match(await page.textContent('#frList'), /Bea/);
    });
    await step('A friend link opened again, one\'s own, a replaced one and a malformed one: one plain sentence each, no new friend', async () => {
      const say = async (token, sentence) => { await page.goto(base + 'profile/#friend=' + token); await page.waitForFunction(t => (document.getElementById('frSay') || {}).textContent === t, sentence); await page.click('#frOk'); await page.waitForTimeout(300); };
      await say(B, 'You and Bea are already friends.');
      await say(A, 'This is your own friend link. Send it to a friend.');
      await say('d'.repeat(32), 'This friend link no longer works. Ask your friend for a new one.');
      await say('nope', 'This friend link does not work. Ask your friend for a new one.');
      assert.strictEqual((await ships()).length, 1);
    });
    await step('Friends on a database without the 4.0 update: one sentence', async () => {
      await page.evaluate(() => {                                           // the stand-in answers as a database without the friends functions
        const sb = window.supabase.createClient(), real = sb.rpc; sb.rpc = (fn, a) => /^friend/.test(fn) ? Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + fn } }) : real(fn, a);
        window.TCFriends.mount(document.getElementById('friends'), { sb, uid: 'u-admin', name: 'Owner', data: window.TCProfile.data() });
      });
      await page.waitForTimeout(600); assert.strictEqual(await page.textContent('#friends'), 'Friends need the 4.0 update.');
    });
    assert.deepStrictEqual(o.errors, [], 'Friend link: page errors or a blocked script'); await o.ctx.close();

    o = await H.open(browser, base, { init: world({}) }); page = o.page;
    await page.goto(base + 'profile/#friend=' + B); await page.waitForSelector('#frInvited');
    await step('A friend link opened signed out: the token is kept for this tab only, and the invitation completes after sign-in', async () => {
      assert.strictEqual(await page.evaluate(() => sessionStorage.getItem('tc-friend')), B); assert.ok(!page.url().includes(B));
      assert.ok(!(await page.evaluate(() => JSON.stringify(Object.keys(localStorage).filter(k => k !== 'fake-db').map(k => localStorage.getItem(k))))).includes(B), 'the token is in localStorage');
      assert.ok(!/Bea/.test(await page.textContent('body')), 'a visitor is told who sent the link');
      await page.click('#signIn'); await signIn(page, 'owner@example.com', 'right-password'); await page.waitForSelector('#frYes');
      assert.strictEqual(await page.textContent('#modalTitle'), 'Bea invited you to be friends'); assert.strictEqual((await ships()).length, 0);
      await page.click('#frYes'); await page.waitForTimeout(1000);
      assert.strictEqual((await ships()).length, 1); assert.strictEqual(await page.evaluate(() => sessionStorage.getItem('tc-friend')), null);
    });
    assert.deepStrictEqual(o.errors, [], 'Friend link, signed out: page errors or a blocked script'); await o.ctx.close();

    console.log(done.map(x => 'ok  ' + x).join('\n')); console.log('\n' + done.length + ' checks passed');
  } catch (e) { console.log(done.map(x => 'ok  ' + x).join('\n')); console.error('\nFAILED after ' + done.length + ' checks: ' + (e && e.message)); process.exitCode = 1; }
  await browser.close(); srv.close();
})();
