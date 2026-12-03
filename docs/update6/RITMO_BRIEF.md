# Ritmo: update brief, 2 December 2026

You're working on **Ritmo** (https://ritmo-running.netlify.app), a running-coach web app: React + Vite, react-router, Supabase for auth and data, Capacitor for the native build. This brief covers **only the changes found on 2 December 2026** (live build `index-BvyP_Bms.js`). Earlier items are already in the app, so don't redo them.

Read the whole brief, look at the images in `images/`, then work through the tasks in order (D1 → D7). After each task, run the app, check it at phone width (390 px) in light and dark themes, and commit separately. Use the app's real components, tokens and wording style. The mockups use stand-in fonts.

## Update 2 Dec: do these first

Tested on build `index-BvyP_Bms.js` (phone screenshots from Ryan).

### D1. "Save changes" looks like it needs the optional note (High, reported)
See `images/u-save-changes-bug.png` (Ryan's phone) and `images/s-log-fixed.png`.
- **Where:** the `LogEntry` page (`/log/:id`). After **Other sport → Record now → Finish**, `OtherSport` saves the entry and navigates to `/log/${id}`. History rows for cross and strength open the same page.
- **Cause:** `disabled: !I || !u`, where `u` (changed) = date, note, sport, minutes or effort differ from the saved values. Nothing changed → dimmed "Save changes" that does nothing when tapped. Typing in **Note (optional)** sets `u` → enabled, so users think the note is required. For strength entries only date and note are editable, so the note is the only way to enable it.
- **Fix:**
  - When arriving from a fresh save (`?saved=1`), show a success banner "✓ Bike saved · 10 min · effort 2" with Undo.
  - Primary actions **Done** (back to Activity/History) and **Post to Hub**.
  - Put the fields under "Edit (optional)". While unchanged, show "No changes · nothing to save" text instead of a disabled button. Show a full-strength "Save changes" only when `u` is true, then "Saved ✓".
  - Replace `window.confirm()` for Delete with the app's own confirm sheet (native pop-ups look out of place in the Capacitor app and block automated tests).
  - Test: record a bike → land on the page → Done works with an empty note. Edit minutes → Save enabled, saves. Strength entry: no note needed for anything.

### D2. Other sports (bike etc.) never reach the Hub (High, reported)
- Auto-post (`hub.autoPost` for runs via `mw()`; `autoPostStrength` loop for `kind 'strength' | 'hyrox'`) never includes `kind 'cross'`. There's no manual post either.
- Add `kind === 'cross'` to the strength/HYROX auto-post loop behind a new pref `hub.autoPostOther` (default on, same `autoSince` and 3-day window). Skip entries under 10 min. Post stats: sport, minutes, distance (if recorded), effort, avg HR, map for outdoor GPS bike/walk if `show_map`.
- "Post to Hub" button on the `LogEntry` page and in the finish flow of Other sport. Hub card design: `images/s-hub-you.png`.
- Profile → Hub settings: toggles for runs / strength / HYROX / other sports.

### D3. Hub "Your runs" tab shows all activities: rename and fix the week card (Med, reported)
- Rename the chip "Your runs" to **"You"** (or "Your activity").
- "Your week" currently reads runs only ("51.1 km · 6 runs · 4:08:18"). Show `total time trained · sessions` on the first line, then "6 runs · 51.1 km · 2 strength · 1 bike", with a time-by-type bar. Keep the daily bars, stacked by type.

### D4. Strength duration "1:00" on finished sessions (Med)
- Two of Ryan's strength posts show Time 1:00 (one with 5 exercises / 10 sets). The duration comes from set timestamps, so ticking sets off at the end gives 1 min.
- On "Finish and save", show the duration as editable (prefilled from the start time, not the first set). If all sets were ticked within 60 s, ask "How long did it take?". Don't auto-post sessions under 5 min. Show "20 min", not "20:00", on Hub cards.
- HYROX Hub card shows "Time 56:16" and "Total 56:16": remove the duplicate.

### D6. Interval detection is wrong on several runs (High, reported)
See `images/s-intervals-fixed.png`. Code: the automatic rep finder ("stretches of at least 15 seconds clearly faster (over 15%) than the running around them") and the lap-based splitter on the Activity "Intervals" tab (`Activity` chunk).

Cases from Ryan's account:
- **strava-21198302219 (2 Dec, 15.31 km):** 2 km at about 4:00 + 1 km jog + 2 km at 3:46. Shown as "3 × 7:15": rep 1 is 0:35 / 0.15 km, then an 8 s "recovery" at 4:43, then rep 2 is 1.81 km. The header 7:15 matches no rep.
- **strava-21150405949 (28 Nov, 5.02 km at 3:47):** two 20 s strides at the start, then the 4.63 km at 3:44 labelled "Cool down".
- **strava-21066824485 (21 Nov, laps):** about 20 identical 23 s reps shown as strides 1–4, intervals 1–8, strides 5–12. "Interval 2" and "Stride 5" are 40 s jogs at about 4:58. Two recovery rows per rep, with standing laps showing "45:01/km". Header "8 × 25 s". "Even reps: only 106 s/km between fastest and slowest".

Rules to implement:
1. Join across short breaks: recovery < 30 s or < 10% of the rep before it → join, and keep a `pauses` note on the rep.
2. Minimum interval rep 45 s. Shorter efforts are strides only as part of a stride block.
3. Continuous fast running (≥ 60% of the run at tempo pace or faster for the athlete, or a single block > 10 min faster than easy pace) → `steady`/`tempo` block. A cool-down must be slower than the work blocks and come after them.
4. Cluster reps by duration/distance and pace (e.g. k-means on duration with tolerance ±20%). One cluster = one set "N × X". Strides = a small cluster of shorter reps clearly before or after a different main set. Never put strides between interval reps.
5. Lap mode: a "rep" lap must be faster than the median of the recovery laps by > 15%. Join consecutive recovery laps. Below 1 m/s, show "standing" with no pace.
6. Header = the real structure; avg rep time/pace only from real reps. Show "Even reps" only when the pace spread is < 3%, otherwise "Rep 3 was fastest".
7. HYROX prompt ("This run has 16 laps…") only when laps alternate in a run/station pattern and aren't all ~1 km auto-laps.
8. Unit tests from the three runs above (save their streams/laps as fixtures).

### D7. Full review fixes
1. **Hidden workout on an easy day (High, Ryan chose "flag and adjust"):** when an easy/recovery session's matched run contains ≥ 2 km (or ≥ 6 min) at threshold or faster, label it "Easy + 4 km fast" and say so in feedback (no more "Pace in your easy range (good)"). Set it as the last hard session in readiness and load. In race week, or if quality is in the next 48 h, keep/make the next days easy and add a Plan changes entry. Example: 2 Dec, planned 7 km easy (taper), ran 15.3 km with 2 × 2 km at ~3:53.
2. **Glitch best efforts:** reject a best effort that is > 3% faster than predicted by current VDOT, unless the run is a race or HR and cadence back it up. Example: 1 km 2:45 and 1 mile 4:45 on 19 Oct with a 3K PB of 9:18. Add "Not a real PB" on Records and recompute.
3. **Taper-aware readiness:** in the 7 days before an A/B race, the label becomes "Taper: keep it easy" / "Race in N days" with taper advice, whatever the score.
4. **Free workouts don't move the strength plan:** progression (`last`, `progress`, skip count) only from planned strength sessions (`sessionId` set). Example: "Strength session 1 · 1 of 3 sets → same again (some sets were missed)".
5. **Data sources (Ryan's choice):** priority order Garmin (pending API keys) → Strava / Health Connect / Apple Health. Merge duplicates across sources by start time ± 2 min and distance ± 2%, keeping the richest streams (laps, HR, cadence). Until Garmin is live, fetch Strava laps (`/activities/{id}/laps`) and HR from health apps where allowed. Insights zones: use streams, else estimate from `avgHr`. Remove "No heart rate data" when average HR exists.
6. **Small:** the Insights 5K estimate should match the race it's based on (15:53, not 15:55) or explain. Coach greeting uses first name. "Strava" capitalised in Data sources. Time totals as "2 h 29 min". The Goals "typical week" shows every day as 17 km: vary easy-day lengths (shorter after quality).
7. **Not doing (Ryan's choice):** auto-joining split runs. Km splits on moving time is parked.

### D5. Several races at once: A (main), B (tune-up), C (training) (new feature, requested)
See `images/s-races-add.png`, `images/s-races-season.png` and `images/s-races-plan.png`.

**UI**
- "Add races" sheet (from Training "+" → Add a race, the race page and Goals): a repeatable row form (name, date, distance chip 5K/10K/Half/Marathon/HYROX/Other with km, optional goal time with `DurationInput`, priority A/B/C), "+ Add another race", one Save button "Save N races and update my plan". Exactly one A race is required; the first race added defaults to A, later ones to B.
- Live checks under the form (rules below) before saving.
- "Your races" season page: a timeline with A/B/C markers and a card per race explaining what it does to the plan. Tap a card to edit or change priority, with a preview of the plan difference before saving.
- On Training, B/C races show in the week with the changed sessions tagged "Changed". One Plan changes entry per race explains the changes.

**Data**
- `races.priority: 'A' | 'B' | 'C'` (the field already exists for HYROX as `priority:"A"`), `races.goalS`, `races.kind` ('road' | 'hyrox' | 'trail' | 'xc'). Migrate existing races to A.

**Plan engine** (`kd` already receives `otherRaces`):
1. Build the plan backwards from the A race as today: phases, peak and taper.
2. For each B race (date order): insert a mini taper (5K/10K 3 days, half 4–5, marathon 7), convert that week's quality to a race-pace sharpener (e.g. 4 × 1 km at B race pace, or 3 × 2 km for a half), move the long run to the week before, put the race on its day (type `race`, `priority 'B'`), then add recovery days (5K 2–3, 10K 3–4, half 5–7, marathon 10–14). Cut that week's target by 20–30%, then return to the A plan's next week without trying to make up lost km.
3. For each C race: replace the nearest quality session that week with the race, make the day before easy and 1–2 days after easy, and keep the weekly target the same.
4. **Conflicts** (return as `warnings` + options, never silent):
   - B inside the A taper → convert to C with a warning.
   - Two A races too close (5K/10K < 4 wk, half < 6, marathon < 10) → suggest making the earlier one B.
   - B longer than A (marathon before a 10K) → offer "race it" vs "run it as a long run".
   - Race in the last 7 days before A → warn.
   - Two races within 6 days → warn.
5. **Mixed sports:** a HYROX race can be B/C in a running plan and the other way round. This replaces the current "Both" behaviour that ends the plan at the first race and drops the second one.
6. **After any race:** when a run on the race date is matched (or the result is entered), update fitness and paces from it (as the time trial already does) and log "Paces updated from your 10K (33:05)" in Plan changes.

**Tests:** half marathon A in 14 weeks + 10K B at week 6 + 5K C at week 2 → peak week unchanged, B week target −25% with a 3-day taper, 4 easy days after, C replaces quality with no taper. Marathon A + marathon B 4 weeks before → warning + options. Changing B → C re-plans only that week ± recovery.

## Check before finishing
- Record a bike → the entry page shows the saved banner and Done. An empty note never blocks anything. Editing minutes enables "Save changes".
- The bike auto-posts to the Hub, and the entry page has "Post to Hub". The Hub "You" tab week card counts all activity types.
- Strength finish lets you edit the time. No "1:00" sessions for real workouts. Hub cards show "20 min".
- Intervals: the three fixture runs show 2 × 2 km, a steady 4.6 km at 3:44 (not cool-down), and one set of ~20 short reps. No HYROX prompt on a 15 km run with auto-laps.
- 2 Dec-style run: labelled "Easy + 4 km fast", readiness counts it as hard, race week stays easy.
- Glitch PBs (1 km 2:45, 1 mile 4:45 on 19 Oct) are gone or marked. Readiness in race week says "Taper". Free workouts don't change the strength plan.
- Several races: add A + B + C in one sheet. The plan shows a mini taper and recovery for B and no taper for C, the A peak week is unchanged, and conflicts give warnings.
