/* Browser smoke test for the web app: opens the site in a headless Chromium, with tests/web/fake-supabase.js standing in
   for the database, and checks the main things two different people can do. It never touches your real data.

     npm i -D playwright && npx playwright install chromium     (once)
     node tests/web/smoke.js

   The logic tests (node --test tests/web/*.test.js) need nothing installed; the database rules are tested in tests/db. */
const assert = require('node:assert');
const H = require('./harness.js');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { try { chromium = require(process.env.PLAYWRIGHT_PATH || '/opt/npm-global/lib/node_modules/playwright').chromium; } catch (x) { console.error('Playwright is not installed: npm i -D playwright'); process.exit(2); } }

// The first account (the admin, "Owner") with a sample trip to Rome, written into the stand-in database before the page loads.
const seed = (shift, nDays) => `(() => {
  if (localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1');
  localStorage.setItem('fake-session', 'u-admin'); localStorage.setItem('tc-signed', '1');
  const WD = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], start = new Date(); start.setDate(start.getDate() + (${shift}));
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'), days = [];
  for (let i = 0; i < ${nDays}; i++) { const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i); days.push({ k: 'd' + (i+1), date: iso(d), label: WD[d.getDay()] + ' ' + d.getDate(), title: '', note: '', rain: '', slots: ['am','pm'] }); }
  const P = [['Colosseum',41.8902,12.4922,2,5],['Roman Forum',41.8925,12.4853,1.5,5],['Pantheon',41.8986,12.4769,0.75,5],['Trevi Fountain',41.9009,12.4833,0.5,4],['Vatican Museums',41.9065,12.4536,3,5],['Piazza Navona',41.8992,12.4731,0.5,4],['Trastevere',41.8897,12.4700,2,4],['Borghese Gallery',41.9142,12.4921,2,5]];
  const catalog = P.map(p => ({ id: p[0].toLowerCase().replace(/[^a-z0-9]+/g,'-'), name: p[0], area: 'Centro', lat: p[1], lon: p[2], cat: 'sights', indoor: false, hours: p[3], kid: 1, closed: [], closedWd: p[0] === 'Borghese Gallery' ? [1] : [], times: '9–19', tip: 'Book ahead.', desc: 'Worth the visit.', wiki: '', suggest: '', stars: p[4], price: '€18', visit: 'Outside', sunset: false, free: false }));
  const T = { id: 'rome-test', db: true, title: 'Rome', city: 'Rome, Italy', lang: 'English', wikiLang: 'en', dates: '', base: [41.8986, 12.4769], sunset: '', cap: { am: 3.5, pm: 3.5 }, pace: { detour: 1.25, minPerKm: 13 }, days,
    categories: { sights: 'Sights' }, catalog, guide: {}, transport: '', strings: {}, mode: 'city', stays: [], tz: 'Europe/Rome', practical: { currency: 'Euro (EUR).' } };
  localStorage.setItem('fake-db', JSON.stringify({ admin: 'u-admin', users: [{ id: 'u-admin', email: 'owner@example.com', password: 'right-password', name: 'Owner' }],
    profiles: [{ user_id: 'u-admin', name: 'Owner', color: '#0A6C94' }], user_data: [{ user_id: 'u-admin', plan: { f: { LIS: 'w', FCO: 'v' } }, bucket: [], year: {} }],
    trips: [{ id: T.id, owner: 'u-admin', data: T, created_at: new Date().toISOString() }], trip_plans: [],
    trip_private: [{ trip_id: T.id, data: { bookings: [{ id: 'b1', type: 'biglietto', date: days[0].date, title: 'Colosseum', start: '10:30', from: 'Piazza del Colosseo, Roma', ref: 'COL-123' }] } }] }));
})();`;
const db = page => page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')));
const done = [];
const step = async (name, fn) => { await fn(); done.push(name); };

(async () => {
  const { srv, base } = await H.serve(), browser = await chromium.launch();
  try {
    // ================= the first person (the admin): Plan =================
    let o = await H.open(browser, base, { init: seed(0, 4), viewport: { width: 1200, height: 900 } }), page = o.page;
    const rows = () => page.locator('#list > li').count();
    const mine = async () => (await db(page)).user_data.find(r => r.user_id === 'u-admin');
    await page.goto(base + '#routes'); await page.waitForTimeout(900);
    await step('Plan lists destinations, with the wishlist kept in the account', async () => { assert.ok(await rows() > 50); assert.strictEqual(await page.textContent('#own-name'), 'Owner'); await page.fill('#f-q', 'lisbon'); assert.strictEqual(await page.inputValue('#list > li:first-child select.st'), 'w'); await page.fill('#f-q', ''); });
    await step('Plan: no nights control; each place is priced at its own shortest stay', async () => { assert.strictEqual(await page.locator('#f-nights').count(), 0); assert.match(await page.textContent('#summary'), /shortest stay recommended/); });
    await step('Plan: no leaving date; the guide link carries the month and the destination', async () => {
      assert.strictEqual(await page.locator('#f-date').count(), 0);
      await page.fill('#f-q', 'lisbon'); assert.strictEqual(await rows(), 1); await page.click('#list > li:first-child summary');
      assert.match(await page.getAttribute('#list > li:first-child a[href^="guide/"]', 'href'), /days=\d+&month=\d+&dest=LIS/);
      await page.fill('#f-q', '');
    });
    await step('Plan: sort and airport filter', async () => { await page.selectOption('#f-sort', 'flight'); const n = await rows(); await page.selectOption('#f-apt', 'C'); assert.ok(await rows() < n); await page.selectOption('#f-apt', ''); await page.selectOption('#f-sort', 'match'); });
    await step('Plan: a status is saved to the person\'s own list', async () => { await page.fill('#f-q', 'madrid'); await page.selectOption('#list > li:first-child select.st', 'w'); await page.waitForTimeout(1100); assert.strictEqual((await mine()).plan.f.MAD, 'w'); await page.fill('#f-q', ''); });
    await step('Plan: the admin can edit a destination and country figures', async () => {
      await page.click('#mg-routes summary'); await page.selectOption('#mg-pick', 'LIS'); await page.uncheck('[data-mo="0"]'); await page.fill('#md-t', '77'); await page.click('#md-save'); await page.waitForTimeout(300);
      const row = (await db(page)).site_data.find(r => r.key === 'routes'); assert.strictEqual(row.is_public, true); assert.strictEqual(row.data.edits.LIS.t, 77);
      await page.click('#mg-countries summary'); await page.selectOption('#mc-pick', 'Malta'); await page.selectOption('#mc-l', '1'); await page.click('#mc-save'); await page.waitForTimeout(300);
      assert.strictEqual((await db(page)).site_data.find(r => r.key === 'countries').data.safety.Malta.l, 1);
    });
    await step('Explore, My list: a bucket-list entry with a country shows its figures', async () => {
      await page.click('#tab-map'); assert.ok(await page.locator('#ml-form').isHidden()); await page.click('#ml-new'); await page.fill('#ml-text', 'See the northern lights'); await page.selectOption('#ml-country', 'Norway'); await page.click('#ml-add'); await page.waitForTimeout(400);
      const b = (await mine()).bucket[0]; assert.strictEqual(b.text, 'See the northern lights'); assert.strictEqual(b.country, 'Norway');
      assert.match(await page.textContent('#ml-list'), /Best months/); assert.match(await page.textContent('#ml-list'), /Flight from London/); assert.ok(await page.locator('#ml-when .wrow').count() >= 2);
      await page.click('#ex-tabs [data-v="month"]'); assert.ok(await page.locator('#map').isVisible()); await page.click('#tab-routes');
    });
    let wishLink, bucketLink;
    await step('Plan: links to the wishlist and the bucket list', async () => {
      await page.click('#friends summary'); await page.click('[data-mk="wishlist"]'); await page.waitForTimeout(300); await page.click('[data-mk="bucket"]'); await page.waitForTimeout(300);
      wishLink = await page.inputValue('#sh-url-wishlist'); bucketLink = await page.inputValue('#sh-url-bucket'); assert.match(wishLink, /\?share=[0-9a-f]{32}$/); assert.notStrictEqual(wishLink, bucketLink);
    });
    assert.deepStrictEqual(o.errors, [], 'Plan: page errors');

    // ================= the first person: a trip, and a link to it =================
    const trip = async () => (await db(page)).trips.find(t => t.id === 'rome-test').data;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + 'guide/?trip=rome-test'); await page.waitForTimeout(1100);
    await step('Guide opens on today, with the bar at the bottom', async () => { assert.strictEqual(await page.locator('.nowcard').count(), 1); assert.strictEqual(await page.locator('#bbar button').count(), 5); });
    await step('Guide: every day has its own colour', async () => { const c = await page.evaluate(() => ['d1', 'd2', 'd3', 'd4'].map(k => getComputedStyle(document.documentElement).getPropertyValue('--d' + k).trim())); assert.strictEqual(new Set(c).size, 4); });
    await page.click('#bbar [data-v="itin"]'); await page.click('#useDraft'); await page.waitForTimeout(300); await page.locator('.ovc').nth(1).click(); await page.waitForTimeout(400);
    await step('Guide: stops have times and can be ticked off', async () => { assert.match(await page.locator('.card .when').first().textContent(), /^\d\d:\d\d–\d\d:\d\d$/); await page.locator('.card [data-act="done"]').first().click(); await page.waitForTimeout(150); assert.strictEqual(await page.locator('.card.is-done').count(), 1); });
    await step('Guide: a day can be edited', async () => { await page.click('#dayEdit'); await page.fill('#dTitle', 'Old Rome'); await page.locator('#dCols button').nth(3).click(); await page.click('#dOk'); await page.waitForTimeout(300); const d = (await trip()).days[1]; assert.strictEqual(d.title, 'Old Rome'); assert.match(d.color, /^#[0-9A-F]{6}$/i); });
    const more = async v => { await page.click('#bbar [data-more]'); await page.locator(`#sheetGrid button[data-v="${v}"]`).click(); await page.waitForTimeout(300); };
    await step('Guide: dates and length can be changed; closing days follow', async () => {
      await more('set'); await page.click('#sTrip');
      const d = new Date(); d.setDate(d.getDate() + 40); await page.fill('#tStart', d.toISOString().slice(0, 10)); await page.fill('#tDays', '9'); await page.click('#tOk'); await page.waitForTimeout(300);
      const T = await trip(); assert.strictEqual(T.days.length, 9); assert.strictEqual(T.days[0].date, d.toISOString().slice(0, 10));
      assert.deepStrictEqual(T.catalog.find(c => c.name === 'Borghese Gallery').closed, T.days.filter(x => new Date(x.date + 'T12:00').getDay() === 1).map(x => x.k));
    });
    await step('Guide: bookings have shortcuts', async () => { await page.click('#bbar [data-v="book"]'); assert.match(await page.locator('.tleg .sc').first().textContent(), /Copy code.*Navigate/); });
    await step('Guide: the currency converter works from a saved rate', async () => { await more('info'); await page.click('#fxGet'); await page.waitForTimeout(400); await page.fill('#fxA', '119'); assert.strictEqual(await page.inputValue('#fxB'), '100'); });
    let tripLink;
    await step('Guide: a link to the trip lets people plan together; the tick box makes it view only', async () => {
      await more('set'); await page.waitForTimeout(400); await page.click('#shMake'); await page.waitForTimeout(400); tripLink = await page.inputValue('#shUrl'); assert.match(tripLink, /\?share=[0-9a-f]{32}$/);
      let s = (await db(page)).shares.find(x => x.kind === 'trip'); assert.strictEqual(s.can_edit, true); assert.strictEqual(s.with_bookings, false);
      await page.uncheck('#shEdit'); await page.waitForTimeout(400); s = (await db(page)).shares.find(x => x.kind === 'trip'); assert.strictEqual(s.can_edit, false);
    });
    assert.deepStrictEqual(o.errors, [], 'Guide: page errors');

    // ================= a second person signs up and opens the links =================
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(base + '#routes'); await page.waitForTimeout(700); await page.click('#signout'); await page.waitForTimeout(900);
    await step('Signed out: Plan is closed and the device keeps nothing of the first person', async () => { assert.ok(await page.locator('#tab-routes').isHidden()); assert.strictEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => /^(tripdata:|trippriv:|srp-flags|tc-me|tc-bucket|tc-bpicks)/.test(k)).length), 0); });
    await page.goto(wishLink); await page.waitForTimeout(900);
    await step('A link opened without an account asks to sign up; a new account is created', async () => {
      await page.fill('#accName', 'Bea'); await page.fill('#accEmail', 'bea@example.com'); await page.fill('#accPass', 'a-long-password'); await page.click('#accForm button[type="submit"]'); await page.waitForTimeout(1500);
      assert.strictEqual(await page.textContent('#own-name'), 'Bea'); assert.strictEqual((await db(page)).users.length, 2);
    });
    await step('The second person sees the shared wishlist, and nothing else of the first person', async () => {
      assert.match(await page.textContent('#share-body'), /Owner’s wishlist/); assert.match(await page.textContent('#share-body'), /Top 10: 2/);   // Lisbon and Madrid; the places themselves are marked in the list
      assert.ok(await page.locator('#mg-routes').isHidden());                                         // not the admin: no managing of destinations
      // not the admin: Places in place of Plan. Cards with four buttons, and no price anywhere on the page.
      assert.strictEqual(await page.textContent('#tab-routes'), 'Places'); assert.ok(await page.locator('#f-nights').isHidden()); assert.ok(await page.locator('#yearplan').isHidden());
      assert.ok(!/£/.test(await page.innerText('#view-routes')), 'a price is shown to a person who is not the admin');
      await page.fill('#pl-q', 'lisbon'); assert.strictEqual(await page.locator('#list > li.pcard').count(), 1);
      assert.match(await page.textContent('#list .wchip.t'), /^Owner ★★★$/);                          // what the first person chose, as a small box on the place
      await page.click('#list .pmore summary'); assert.match(await page.textContent('#list .pmore'), /Highlights[\s\S]*Best time to visit[\s\S]*Weather through the year/);   // the full details, without prices
      assert.ok(!/£/.test(await page.innerText('#view-routes')), 'a price is shown in the details of a place');
      assert.strictEqual(await page.getAttribute('#list [data-pl="w"]', 'aria-pressed'), 'false');   // their own list starts empty
      await page.click('#list [data-pl="w"]'); await page.waitForTimeout(1100);
      assert.strictEqual((await db(page)).user_data.find(r => r.user_id !== 'u-admin').plan.f.LIS, 'w');
      await page.reload(); await page.waitForTimeout(900); await page.click('#pl-show [data-v="w"]'); assert.strictEqual(await page.locator('#list > li.pcard').count(), 1);   // the choice survives a reload
      await page.click('#pl-show [data-v="all"]');
      await page.goto(base + 'guide/'); await page.waitForTimeout(900); assert.strictEqual(await page.locator('.ovc').count(), 0);   // no trips yet: the first person's is not visible
    });
    await page.goto(bucketLink); await page.waitForTimeout(1200);
    await step('The bucket list link adds that list too, and the second person says what interests them', async () => {
      assert.match(await page.textContent('#share-body'), /Owner’s bucket list/);
      await page.click('#tab-map'); await page.waitForTimeout(300); assert.match(await page.textContent('#ml-shared'), /Owner’s bucket list[\s\S]*northern lights/);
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
      await page.click('#bbar [data-v="cat"]'); await page.waitForTimeout(200);
      assert.ok(await page.locator('.card').count() > 0); assert.strictEqual(await page.locator('.card [data-act="add"], .card [data-act="move"]:not([disabled])').count(), 0);
      await page.click('#bbar [data-v="itin"]'); await page.locator('.ovc').first().click(); await page.waitForTimeout(300); assert.strictEqual(await page.locator('.card [data-act="rm"], .card .grip, #dayEdit, #dayOpt').count(), 0);
      assert.strictEqual(await page.locator('#bbar [data-v="book"]').count(), 0); await page.click('#bbar [data-more]'); assert.strictEqual(await page.locator('#sheetGrid button[data-v="set"]').count(), 0);
    });
    assert.deepStrictEqual(o.errors, [], 'Second person: page errors');
    // the owner now allows editing and bookings (done here straight in the stand-in database, as the owner's two tick boxes would)
    await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('fake-db')), s = d.shares.find(x => x.kind === 'trip'); s.can_edit = true; s.with_bookings = true; localStorage.setItem('fake-db', JSON.stringify(d)); });
    await page.goto(base + 'guide/?trip=rome-test'); await page.waitForTimeout(1500);
    await step('With "edit" and "bookings" switched on, the second person can change the plan and read the bookings', async () => {
      assert.match(await page.textContent('#crumb'), /you can edit/);
      const before = JSON.stringify((await db(page)).trip_plans.find(p => p.trip_id === 'rome-test').days);
      await page.click('#bbar [data-v="cat"]'); await page.waitForTimeout(200); await page.locator('.card [data-act="move"]:not([disabled])').first().click(); await page.waitForTimeout(150); await page.locator('#sheetGrid button').last().click(); await page.waitForTimeout(700);
      assert.notStrictEqual(JSON.stringify((await db(page)).trip_plans.find(p => p.trip_id === 'rome-test').days), before);
      assert.strictEqual(await page.locator('#dayEdit').count(), 0);                                  // the plan and the places, not the trip itself
      await page.click('#bbar [data-v="book"]'); await page.waitForTimeout(200); assert.strictEqual(await page.locator('.tleg').count(), 1); assert.strictEqual(await page.locator('#addBook').count(), 0);
    });
    await page.goto(base + 'flights/'); await page.waitForTimeout(1000);
    await step('Flights: a log of their own', async () => {
      await page.click('#addFlight'); await page.fill('#fFrom', 'LHR'); await page.waitForTimeout(150); await page.locator('#fFromS button').first().click(); await page.fill('#fTo', 'FCO'); await page.waitForTimeout(150); await page.locator('#fToS button').first().click(); await page.click('#fOk'); await page.waitForTimeout(500);
      const f = (await db(page)).flights; assert.strictEqual(f.length, 1); assert.notStrictEqual(f[0].owner, 'u-admin');
    });
    await step('Deleting the account removes that person and leaves the first person untouched', async () => {
      await page.click('#acctMe'); await page.fill('#accDel', 'DELETE'); await page.click('#accDelGo'); await page.waitForTimeout(1500);
      const d = await db(page); assert.deepStrictEqual(d.users.map(u => u.email), ['owner@example.com']); assert.strictEqual(d.flights.length, 0); assert.strictEqual(d.share_members.length, 0);
      assert.strictEqual(d.trips.length, 1); assert.strictEqual(d.user_data.find(r => r.user_id === 'u-admin').plan.f.LIS, 'w');
    });
    assert.deepStrictEqual(o.errors, [], 'Second person, later: page errors'); await o.ctx.close();
    console.log(done.map(x => 'ok  ' + x).join('\n')); console.log('\n' + done.length + ' checks passed');
  } catch (e) { console.log(done.map(x => 'ok  ' + x).join('\n')); console.error('\nFAILED after ' + done.length + ' checks: ' + (e && e.message)); process.exitCode = 1; }
  await browser.close(); srv.close();
})();
