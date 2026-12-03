// Update 6 (2 Dec), D1 to D4:
// - D1: after recording a bike the entry page says "Bike saved", has Done and Post to Hub, and never shows a dimmed
//   "Save changes"; an empty note blocks nothing; Delete asks in the app's own sheet
// - D2: other sports are posted to the Hub automatically (not under 10 min), and can be posted by hand
// - D3: the Hub tab is "You", and "Your week" counts every kind of training
// - D4: a strength workout ticked off in a rush asks how long it took; Hub cards say "32 min"
// Usage: node -r ./e2e/fixed-date.cjs e2e/u6-log.cjs (app on :4173). Made-up runner only.
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const { createMock } = require('./mock-supabase.cjs');
const { ryanRows } = require('./fixtures/ryan.cjs');
const APP = process.env.APP_URL || 'http://localhost:4173';
const SUPA = 'https://gujuzacfqxbwfpprkgrx.supabase.co';
const OUT = path.join(__dirname, 'out', 'u6-log'); fs.mkdirSync(OUT, { recursive: true });
let passed = 0, failed = 0;
const check = (ok, name) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); ok ? passed++ : failed++; };
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const mock = createMock();
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { try { sessionStorage.setItem('ritmo:splash-shown', '1'); localStorage.setItem('ritmo:maps', 'off'); } catch { /* */ } });
  await mock.install(ctx, SUPA);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  let dialogs = 0; page.on('dialog', (d) => { dialogs++; d.accept(); });
  const email = 'u6-log@test.ritmo';
  await page.goto(`${APP}/signup`);
  await page.locator('#su-email').fill(email); await page.locator('#su-password').fill('Runner2026');
  for (const c of await page.locator('.consent input').all()) await c.check();
  await page.getByRole('button', { name: 'Create account' }).click(); await page.getByText('Check your email').waitFor();
  await page.goto(`${APP}/login?confirmed=1${mock.linkFor(email, 'signup')}`);
  await page.waitForURL(/setup/);
  const uid = mock.state.users.get(email).id;
  const rows = ryanRows(uid, new Date());
  for (const t of Object.keys(rows)) mock.state.tables[t].push(...rows[t]);
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  const prof = () => mock.state.tables.profiles.find((r) => r.user_id === uid).data.profile;
  const log = () => prof().log ?? [];
  const posts = () => mock.state.tables.posts.filter((p) => p.user_id === uid);
  const main = () => page.locator('main').innerText();
  const noOverflow = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

  // ---- Join the Hub (automatic posting on)
  await page.goto(`${APP}/hub`);
  await page.getByText('Share your runs on the Hub?').waitFor({ timeout: 15000 });
  check(/strength sessions and other sports are posted automatically/.test(await main()), 'joining says other sports are posted too');
  await page.locator('#hub-name').fill('Sam Bike');
  await page.getByRole('button', { name: 'Yes, share my runs on the Hub' }).click();
  await page.waitForTimeout(3000);
  check((await page.locator('.hub-filter .chip').allInnerTexts()).join('|') === 'Following|Everyone|You', 'the Hub tabs are Following, Everyone, You');

  // ---- D1: record a bike, land on its page
  await page.goto(`${APP}/other`); await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Start bike' }).click(); await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: '2', exact: true }).click();
  await page.getByRole('button', { name: 'Save bike' }).click(); await page.waitForURL(/\/log\/.+saved=1/); await page.waitForTimeout(500);
  let text = await main();
  const banner = page.locator('.saved-banner');
  check(/Bike saved · 1 min · effort 2/.test(await banner.innerText()) && await banner.getByRole('button', { name: 'Undo' }).count() === 1, 'the page says "Bike saved · 1 min · effort 2" with Undo');
  check(await page.locator('.toast-action').count() === 0, 'no second "saved" message on top of it');
  check(await page.getByRole('button', { name: 'Done' }).count() === 1 && await page.getByRole('button', { name: 'Post to Hub' }).count() === 1, 'Done and Post to Hub are the main actions');
  check(await page.getByRole('button', { name: 'Save changes' }).count() === 0 && /No changes · nothing to save/.test(text), 'no dimmed "Save changes": it says there is nothing to save');
  check(await page.locator('main button[disabled]').count() === 0, 'nothing on the page looks tappable and is not');
  check(/Edit\s*optional/i.test(text) && /Note \(optional\)/.test(text), 'the fields are under "Edit · optional"');
  check(await noOverflow(), 'no sideways scroll at 390 px (entry page)');
  await page.screenshot({ path: path.join(OUT, '01-saved.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, '01-saved-dark.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });

  // A one-minute ride is not posted automatically, but can be posted by hand
  await page.waitForTimeout(3500);
  check(posts().length === 0, 'a ride under 10 minutes is not posted automatically');
  await page.getByRole('button', { name: 'Post to Hub' }).click(); await page.waitForTimeout(1500);
  check(posts().length === 1 && posts()[0].stats.type === 'cross' && posts()[0].title === 'Bike' && posts()[0].stats.distanceM === 0, 'Post to Hub posts it as a Bike post (no running distance)');
  check(await page.getByRole('link', { name: /On the Hub/ }).count() === 1 && await page.getByRole('button', { name: 'Post to Hub' }).count() === 0, 'the button becomes "On the Hub"');
  await page.waitForTimeout(2800);
  check(!!log().find((e) => e.sport === 'Bike').postId, 'the post is recorded on the entry');

  // Editing the minutes brings the Save button; the note is never needed
  await page.locator('#le-min').fill('25'); await page.locator('#le-min').blur();
  check(await page.getByRole('button', { name: 'Save changes' }).isEnabled(), 'changing the minutes shows "Save changes"');
  await page.getByRole('button', { name: 'Save changes' }).click(); await page.waitForTimeout(300);
  check(/Saved/.test(await page.locator('[aria-labelledby="le-edit"]').innerText()) && await page.getByRole('button', { name: 'Save changes' }).count() === 0, 'then it says Saved');
  await page.waitForTimeout(2800);
  check(log().find((e) => e.sport === 'Bike').minutes === 25 && !log().find((e) => e.sport === 'Bike').text, 'saved with an empty note (25 min)');
  await page.getByRole('button', { name: 'Done' }).click(); await page.waitForURL(/\/record$/);
  check(true, 'Done goes back to Activity');

  // ---- D2: a longer ride is posted by itself
  await page.goto(`${APP}/other?log=1`); await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Swim', exact: true }).click();
  await page.getByRole('button', { name: 'Save swim' }).click(); await page.waitForURL(/\/history$/); await page.waitForTimeout(6000);
  const swim = posts().find((p) => p.title === 'Swim');
  check(!!swim && swim.stats.movingS === 45 * 60 && swim.stats.cross.effort === 4 && swim.visibility === 'followers', 'a 45-minute swim is posted automatically, to followers');
  check(!!log().find((e) => e.sport === 'Swim').postId, 'and its post is recorded on the entry');

  // Deleting asks in the app's own sheet, and takes the post with it
  await page.locator('.feed-row', { hasText: 'Swim' }).first().click(); await page.waitForURL(/\/log\//); await page.waitForTimeout(400);
  check(await page.locator('.saved-banner').count() === 0, 'an entry opened from History has no "saved" banner');
  await page.getByRole('button', { name: 'Delete' }).click();
  const sheet = page.getByRole('dialog');
  check(/Delete this swim\?/.test(await sheet.innerText()) && /Hub post is removed too/.test(await sheet.innerText()), 'Delete asks in a sheet, and says the Hub post goes too');
  await page.screenshot({ path: path.join(OUT, '02-delete-sheet.png') });
  await sheet.getByRole('button', { name: 'Cancel' }).click(); await page.waitForTimeout(200);
  check(log().some((e) => e.sport === 'Swim'), 'Cancel keeps it');
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await page.waitForURL(/\/history$/); await page.waitForTimeout(2800);
  check(!log().some((e) => e.sport === 'Swim') && !posts().some((p) => p.title === 'Swim'), 'Delete removes the entry and its post');
  check(dialogs === 0, 'no browser pop-up was used');

  // The switch for other sports
  await page.goto(`${APP}/profile/hub`); await page.waitForTimeout(1500);
  text = await main();
  check(/Strength sessions/.test(text) && /HYROX sessions/.test(text) && /Other sports/.test(text), 'Hub and privacy has a switch per kind');
  await page.screenshot({ path: path.join(OUT, '03-hub-settings.png'), fullPage: true });
  await page.getByLabel(/Other sports/).uncheck(); await page.waitForTimeout(2800);
  check(prof().hub.autoPostOther === false, 'other sports can be turned off');
  await page.goto(`${APP}/other?log=1`); await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Row', exact: true }).click();
  await page.getByRole('button', { name: 'Save row' }).click(); await page.waitForURL(/\/history$/); await page.waitForTimeout(5000);
  check(!posts().some((p) => p.title === 'Row'), 'then a row is not posted');

  // ---- D3 and D4: the Hub "You" tab
  const p = prof();
  p.log = [...(p.log ?? []), { id: 'st-u6', date: ymd(Date.now()), kind: 'strength', minutes: 32, rpe: 6, at: new Date(Date.now() + 10 * 60e3).toISOString(), strength: { title: 'Strength session 1', source: 'free', exercises: [{ id: 'bw-squat', name: 'Body-weight squat', planned: 3, sets: [{ reps: 12 }, { reps: 12 }, { reps: 12 }] }] } }];
  mock.state.tables.posts.push({ id: crypto.randomUUID(), user_id: uid, activity_id: null, title: 'HYROX simulation', body: null, visibility: 'followers', show_map: false, show_hr: false, route: null, city: null,
    stats: { distanceM: 0, paceS: 0, movingS: 3376, type: 'strength', typeLabel: 'HYROX', hyrox: true, strength: { exercises: 8, sets: 8, top: [{ name: 'Total', dose: '56:16' }, { name: 'Running', dose: '36:00' }] } }, ritmo_count: 0, comment_count: 0, created_at: new Date().toISOString() });
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  await page.goto(`${APP}/hub?feed=you`); await page.waitForTimeout(6000);
  check(posts().some((x) => x.title === 'Strength session 1'), 'a 32-minute strength session is posted automatically');
  await page.reload(); await page.waitForTimeout(4000);
  check(await page.locator('.hub-filter .chip[aria-pressed="true"]').innerText() === 'You', 'the "On the Hub" link opens the You tab');
  const week = await page.locator('.hub-week').innerText();
  check(/trained · \d+ sessions/.test(week) && /\d+ runs? · [\d.]+ km/.test(week) && /1 strength/.test(week) && /1 bike/.test(week) && /1 row/.test(week), `"Your week" counts every kind of training (${week.replace(/\n/g, ' | ').slice(0, 120)})`);
  check(!/\d:\d\d:\d\d/.test(week), 'its time is in words, not like a clock');
  check(await page.locator('.hub-week .type-bar span').count() >= 3, 'with a time-by-type bar');
  text = await main();
  const st = page.locator('.hub-post, article', { hasText: 'Strength session 1' }).first();
  check(/32 min/.test(await st.innerText()) && !/32:00/.test(await st.innerText()), 'the strength post says "32 min", not "32:00"');
  const bikePost = page.locator('article.hub-post').filter({ has: page.locator('[id^="post-"]', { hasText: /^Bike$/ }) }).first();
  check(/Time\s*25 min/.test(await bikePost.innerText()) && /Effort\s*2\/10/.test(await bikePost.innerText()), 'the bike post shows time and effort');
  const hx = page.locator('.hub-post, article', { hasText: 'HYROX simulation' }).first();
  check((await hx.innerText()).match(/56:16/g)?.length === 1, 'a HYROX post shows its time once');
  check(await noOverflow(), 'no sideways scroll at 390 px (Hub)');
  await page.screenshot({ path: path.join(OUT, '04-hub-you.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, '04-hub-you-dark.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });

  // ---- D4: a workout ticked off in a rush asks how long it took
  await page.goto(`${APP}/strength`); await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Add Goblet squat', exact: true }).click();
  await page.getByLabel('Sets of Goblet squat').fill('2');
  await page.getByRole('button', { name: /^Start workout/ }).click(); await page.waitForURL(/strength\/free/); await page.waitForTimeout(900);
  for (let i = 0; i < 2; i++) { await page.getByRole('button', { name: 'Set done' }).click(); await page.waitForTimeout(400); const sk = page.getByRole('button', { name: 'Skip' }); if (await sk.isVisible().catch(() => false)) { await sk.click(); await page.waitForTimeout(300); } }
  if (!(await page.getByText('Workout done').isVisible().catch(() => false))) { await page.getByRole('button', { name: 'Finish workout' }).click(); await page.waitForTimeout(400); }
  text = await main();
  check(/How long did it take\?/.test(text) && await page.getByRole('button', { name: 'Save workout' }).count() === 0 && /Add how long it took/.test(text), 'sets ticked off in seconds: it asks how long the workout took');
  await page.screenshot({ path: path.join(OUT, '05-how-long.png'), fullPage: true });
  await page.locator('#sp-took').fill('40'); await page.locator('#sp-took').blur();
  check(/Time\s*40 min/.test(await main()), 'the summary shows the time given (40 min)');
  await page.getByRole('button', { name: 'Save workout' }).click(); await page.waitForTimeout(3000);
  const saved = log().filter((e) => e.kind === 'strength').pop();
  check(saved && saved.minutes === 40, `saved with 40 minutes, not 1 (${saved && saved.minutes})`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  console.log(`\n| ${passed} passed, ${failed} failed |`);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
