// Update 6 (2 Dec), D5: several races at once.
// - "Add races": three races in one form (A, B, C), one main race, live checks, a preview, one Save button
// - "Your races": the season line and a card for each race saying what it does to the plan
// - Training: the B and C races sit in their weeks, changed sessions are tagged "Changed", one Plan changes entry each
// - Editing a race: changing B to C shows what changes before saving; conflicts give a warning with options
// Usage: node -r ./e2e/fixed-date.cjs e2e/u6-races.cjs (app on :4173). Made-up runner only.
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const { createMock } = require('./mock-supabase.cjs');
const { ryanRows } = require('./fixtures/ryan.cjs');
const APP = process.env.APP_URL || 'http://localhost:4173';
const SUPA = 'https://gujuzacfqxbwfpprkgrx.supabase.co';
const OUT = path.join(__dirname, 'out', 'u6-races'); fs.mkdirSync(OUT, { recursive: true });
let passed = 0, failed = 0;
const check = (ok, name) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); ok ? passed++ : failed++; };

(async () => {
  const mock = createMock();
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { try { sessionStorage.setItem('ritmo:splash-shown', '1'); localStorage.setItem('ritmo:maps', 'off'); } catch { /* */ } });
  await mock.install(ctx, SUPA);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const email = 'u6-races@test.ritmo';
  await page.goto(`${APP}/signup`);
  await page.locator('#su-email').fill(email); await page.locator('#su-password').fill('Runner2026');
  for (const c of await page.locator('.consent input').all()) await c.check();
  await page.getByRole('button', { name: 'Create account' }).click(); await page.getByText('Check your email').waitFor();
  await page.goto(`${APP}/login?confirmed=1${mock.linkFor(email, 'signup')}`);
  await page.waitForURL(/setup/);
  const uid = mock.state.users.get(email).id;
  const rows = ryanRows(uid, new Date());
  rows.races = []; // no race yet: all three are added in one go
  rows.profiles[0].data.profile = { ...rows.profiles[0].data.profile, daysAvailable: [0, 1, 2, 3, 5, 6], longRunDay: 6, goal: 'A spring half marathon' };
  for (const t of Object.keys(rows)) mock.state.tables[t].push(...rows[t]);
  await page.evaluate(() => indexedDB.deleteDatabase('keyval-store'));
  const races = () => mock.state.tables.races.filter((r) => r.user_id === uid).map((r) => r.data);
  const plan = () => mock.state.tables.plans.filter((r) => r.user_id === uid).map((r) => r.data).pop();
  const main = () => page.locator('main').innerText();
  const noOverflow = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const shot = async (name) => { await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }); };
  // Pick a date in the open race row: months ahead of today, then the day by its label
  const pickDate = async (months, label) => {
    await page.locator('.race-row.open .input.pick').click();
    const sheet = page.getByRole('dialog');
    for (let i = 0; i < months; i++) await sheet.getByRole('button', { name: 'Next month' }).click();
    await sheet.getByRole('gridcell', { name: label, exact: true }).click();
    await sheet.getByRole('button', { name: 'Done' }).click(); await page.waitForTimeout(300);
  };
  const chip = (group, name) => page.locator('.race-row.open').getByRole('group', { name: group }).getByText(name, { exact: true });

  // ---- Your races, empty
  await page.goto(`${APP}/races`); await page.getByText('No races yet').waitFor({ timeout: 15000 });
  await page.getByRole('link', { name: 'Add races' }).first().click(); await page.waitForURL(/races\/add/); await page.getByRole('button', { name: /Save 1 race/ }).waitFor();
  check(/Pick one main race; the others fit around it/.test(await main()), 'the form says one main race, the others fit around it');
  check(await page.getByRole('button', { name: 'Save 1 race and update my plan' }).isVisible(), 'one row: the button says "Save 1 race and update my plan"');

  // ---- Row 1: the half marathon, A by default
  await page.locator('.race-row.open input.input').first().fill('Spring Half');
  await pickDate(3, 'Sunday 21 February');
  await chip('Distance', 'Half').click();
  check(await page.locator('.race-row.open').getByRole('group', { name: 'Priority' }).locator('[aria-pressed="true"], [aria-checked="true"], .chip.on, .chip.selected').first().innerText().then((x) => /A Main/.test(x)).catch(() => false), 'the first race is the A race');
  // ---- Row 2: a 10K six weeks in, B by default
  await page.getByRole('button', { name: 'Add another race' }).click();
  await page.locator('.race-row.open input.input').first().fill('Winter 10K');
  await pickDate(1, 'Sunday 20 December');
  await chip('Distance', '10K').click();
  let text = await main();
  check(/tune-up/i.test(text) && /taper 3 days/.test(text), 'a check says the 10K is a good tune-up with a 3-day taper');
  // ---- Row 3: a 5K in week 2, made a C race
  await page.getByRole('button', { name: 'Add another race' }).click();
  await page.locator('.race-row.open input.input').first().fill('Park 5K');
  await pickDate(0, 'Saturday 21 November');
  await chip('Distance', '5K').click();
  await chip('Priority', 'C Training').click(); await page.waitForTimeout(600);
  check(await page.getByRole('button', { name: 'Save 3 races and update my plan' }).isVisible(), 'three rows: "Save 3 races and update my plan"');
  check(await page.getByTestId('race-preview').isVisible(), 'a preview of the plan is shown before saving');
  check(await noOverflow(), 'Add races fits 390 px');
  await shot('add-races');
  await page.getByRole('button', { name: 'Save 3 races and update my plan' }).click();
  await page.waitForURL(/\/races$/); await page.waitForTimeout(2500);

  // ---- Your races
  text = await main();
  check(/A · Main race/i.test(text) && /B · Tune-up/i.test(text) && /C · Training race/i.test(text), 'Your races has an A, a B and a C card');
  check(text.indexOf('Spring Half') < text.indexOf('Winter 10K'), 'the main race card comes first');
  check(await page.locator('.season-mark').count() === 3, 'the season line has three markers');
  check(/3 easy days before/i.test(text) || /taper/i.test(text.split('Winter 10K')[1] || ''), 'the B card explains its mini taper');
  check(/no taper/i.test(text), 'the C card says there is no taper');
  check(await noOverflow(), 'Your races fits 390 px');
  await shot('your-races');
  const saved = races();
  check(saved.length === 3 && saved.filter((r) => r.priority === 'A').length === 1 && saved.some((r) => r.priority === 'B') && saved.some((r) => r.priority === 'C'), 'three races are in the account: one A, one B, one C');
  const p = plan();
  check(!!p && p.raceId === saved.find((r) => r.priority === 'A').id, 'the plan is built towards the A race');
  const sess = p ? p.sessions : [];
  const bRace = sess.find((s) => s.date === '2026-12-20'), cRace = sess.find((s) => s.date === '2026-11-21');
  check(bRace && bRace.type === 'race' && bRace.forRace && bRace.forRace.priority === 'B', 'the 10K is in the plan on its day as a B race');
  check(cRace && cRace.type === 'race' && cRace.forRace && cRace.forRace.priority === 'C', 'the 5K is in the plan on its day as a C race');
  const after = sess.filter((s) => s.date > '2026-12-20' && s.date <= '2026-12-24');
  check(after.length > 0 && after.every((s) => ['easy', 'recovery', 'rest'].includes(s.type)), 'the four days after the B race are easy or rest');
  const before = sess.filter((s) => s.date >= '2026-12-17' && s.date < '2026-12-20');
  check(before.every((s) => !['tempo', 'intervals', 'long'].includes(s.type) || (s.forRace && s.forRace.what === 'sharpener')), 'the three days before the B race are a taper');
  check((p.changes || []).filter((c) => c.reason === 'race').length === 2, 'Plan changes has one entry for each of the two races');

  // ---- Training: the race in its week, changed sessions tagged
  await page.goto(`${APP}/?day=2026-12-17`); await page.waitForTimeout(3000);
  text = await main();
  check(/Winter 10K/.test(text), 'Training shows the B race in its week');
  check(/Changed/.test(text), 'sessions changed for the race are tagged "Changed"');
  check(await noOverflow(), 'Training fits 390 px');
  await shot('training-b-week');

  // ---- Edit: B to C shows the difference before saving
  await page.goto(`${APP}/races`); await page.waitForTimeout(1500);
  await page.getByRole('link', { name: /Winter 10K: edit/ }).click(); await page.waitForURL(/edit=/); await page.waitForTimeout(800);
  check(/Edit race/.test(await page.locator('header, h1').first().innerText().catch(() => '')) || /Edit race/.test(await page.locator('body').innerText()), 'tapping a card opens the race to edit');
  await chip('Priority', 'C Training').click(); await page.waitForTimeout(800);
  text = await page.getByTestId('race-preview').innerText();
  check(/Saving changes \d+ sessions?/.test(text), 'changing B to C previews how many sessions change');
  const nChanged = Number((text.match(/changes (\d+)/) || [])[1]);
  check(nChanged > 0 && nChanged <= 12, `only the days around the race change (${nChanged})`);
  await shot('edit-race');
  // ---- A conflict: a B race longer than the main race gives a warning with options
  await chip('Priority', 'B Tune-up').click();
  await chip('Distance', 'Marathon').click(); await page.waitForTimeout(800);
  text = await main();
  check(/Check:/.test(text) && await page.locator('.race-check .btn').count() >= 2, 'a B race longer than the main race gives a warning with two options');
  await shot('conflict');
  await page.locator('.race-check .btn', { hasText: /long run/i }).first().click(); await page.waitForTimeout(600);
  check(await page.getByText('Run it as a long run, not raced').isVisible(), 'choosing "long run" marks the race as a long run');
  await page.getByRole('button', { name: 'Save and update my plan' }).click(); await page.waitForURL(/\/races$/); await page.waitForTimeout(2500);
  check(races().filter((r) => r.priority === 'A' && r.date >= '2026-11-12').length === 1, 'after saving there is still exactly one A race');
  check(races().some((r) => r.name === 'Winter 10K' && r.asLongRun === true && r.distanceM === 42195), 'the choice is saved with the race');

  // ---- Dark theme
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => { try { localStorage.setItem('ritmo:theme', 'dark'); } catch { /* */ } document.documentElement.setAttribute('data-theme', 'dark'); });
  await page.goto(`${APP}/races`); await page.waitForTimeout(1500); await shot('your-races-dark');
  await page.goto(`${APP}/races/add`); await page.waitForTimeout(1000); await shot('add-races-dark');

  check(errors.length === 0, `no page errors${errors.length ? `: ${errors[0]}` : ''}`);
  console.log(`\nu6-races | ${passed} passed, ${failed} failed | `);
  await b.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
