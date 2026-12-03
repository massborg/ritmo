// Adaptive training plans: generation by phase, and adaptation with explained changes.
import { QUALITY_TYPES, SESSION_SHORT, sessionOutcome } from './analysis';
import { groupIndex, groupRuns, type RunGroup } from './sessions';
import type { Activity, LogEntry, Phase, Plan, PlanChange, PlannedSession, Profile, SessionFeedback, SessionType } from '../lib/types';
import { addDays, daysBetween, DAY_NAMES, longDate, pace, parseYmd, startOfWeek, uid, weekday, ymd, runDay } from '../lib/format';

/** "Wednesday 28 October" for plan-change notes, so a note can never be mistaken for a different week. */
const dayLabel = (d: string) => longDate(parseYmd(d));
// "a 16.3 km", but "an 8.0 km", "an 11 km", "an 18.2 km": the article follows how the number is said
const article = (km: string) => (/^(8|11|18)(\D|$)|^8\d/.test(km) ? 'an' : 'a');

/** The plan-impact line for a quality session run easy: shown in the plan changes and on the run's page. */
export function swapLine(s: PlannedSession, run: Activity | undefined, sessions: PlannedSession[]): string {
  const next = sessions.find((o) => o.date > s.date && o.status === 'planned' && QUALITY_TYPES.includes(o.type));
  const km = run ? `${(run.distanceM / 1000).toFixed(1)} km` : '';
  const ran = SESSION_SHORT[s.swappedTo ?? 'easy'] ?? 'easy run';
  return `On ${dayLabel(s.date)} you ran ${km ? `${article(km)} ${km} ${ran}` : `an ${ran}`} instead of ${s.title.toLowerCase()}. The ${SESSION_SHORT[s.type] ?? 'session'} won't be added back${next ? `: your next quality session is ${dayLabel(next.date)}'s ${next.title.toLowerCase()}.` : '.'}`;
}
import type { TrainingPaces } from './fitness';
import { hiddenWork, hiddenLine } from './hidden-work';
import { easyRun, generatePlan, type GenInput, type PlanProblem, restDay } from './generator';
import { relabelKm } from './session-view';


export class PlanNotPossible extends Error {
  problem: PlanProblem;
  constructor(problem: PlanProblem) { super(problem.message); this.problem = problem; }
}

/** Builds a plan, or throws PlanNotPossible with the reason and options when the settings do not fit. */
export function buildPlan(input: GenInput): Plan {
  const r = generatePlan(input);
  if (!r.ok) throw new PlanNotPossible(r.problem);
  return r.plan;
}
export type PlanInput = GenInput;

export const PHASE_LABEL: Record<Phase, string> = {
  base: 'Base', build: 'Build', peak: 'Peak', taper: 'Taper', recovery: 'Recovery week', race: 'Race',
};
export const PHASE_EXPLAIN: Record<Phase, string> = {
  base: 'Building aerobic volume and durability with mostly easy running.',
  build: 'Adding threshold and VO2 max work on top of your base.',
  peak: 'Race-specific sessions at the paces you will need.',
  taper: 'Cutting volume so you arrive fresh, while keeping some intensity.',
  recovery: 'A lighter week so your body absorbs the last three.',
  race: 'Race week.',
};

const KEY: SessionType[] = ['long', 'threshold', 'vo2max', 'tempo', 'hills', 'race'];
const HARDER: SessionType[] = ['threshold', 'vo2max', 'tempo', 'hills'];

/**
 * Apply adaptations to a plan given what actually happened. Idempotent: each change has a stable id.
 */
/** A matched run completes a session from 80% of its planned distance or time */
export const PART_DONE = 0.8;

export function adaptPlan(opts: {
  plan: Plan;
  activities: Activity[];
  feedback: SessionFeedback[];
  profile: Profile;
  today: Date;
  typeOf: (a: Activity) => SessionType;
  paces: TrainingPaces;
}): Plan {
  const { activities, feedback, profile, today, typeOf, paces } = opts;
  const plan: Plan = { ...opts.plan, sessions: opts.plan.sessions.map((s) => ({ ...s })), changes: [...opts.plan.changes] };
  const t = ymd(today);
  const has = (id: string) => plan.changes.some((c) => c.id === id);
  const log = (id: string, reason: PlanChange['reason'], summary: string) => {
    if (!has(id)) plan.changes.push({ id, at: new Date().toISOString(), reason, summary });
  };
  const byDate = new Map<string, Activity[]>();
  for (const a of activities) {
    const k = runDay(a.startTime);
    byDate.set(k, [...(byDate.get(k) ?? []), a]);
  }
  const used = new Set<string>();

  // 1) Match completed runs to planned sessions (update 3, §1.6). Runs less than 30 minutes apart are one session in
  // parts (Strava runs too). The planned session is matched to the best-fitting part or session of its day: one that
  // does what was planned first, then the closest distance. Other runs that day are extra. Today, a run that doesn't
  // match yet is not judged until the day is over (another run may still come).
  const units = groupRuns(activities, new Set(profile.splitRuns ?? []));
  const unitOf = groupIndex(units);
  const unitsOn = (d: string) => units.filter((g) => g.date === d && !used.has(g.id));
  const repsDone = (g: RunGroup) => g.parts.some((p) => p.reps?.some((r) => r.kind === 'work' && r.timeS));
  const fits = (s: PlannedSession, g: RunGroup) => repsDone(g) || sessionOutcome(s.type, typeOf(g.main)).status === 'done';
  const best = (s: PlannedSession, gs: RunGroup[]) => [...gs].sort((x, y) => Number(fits(s, y)) - Number(fits(s, x)) || Math.abs(x.totalM - s.distanceM) - Math.abs(y.totalM - s.distanceM))[0];
  // A strength-only day is done once its workout is saved (update 3, §5): it counts toward sessions done
  const strengthDone = new Set((profile.log ?? []).filter((e) => e.kind === 'strength' && e.strength?.sessionId).map((e) => e.strength!.sessionId!));
  for (const s of plan.sessions) if (s.type === 'rest' && s.strengthPlan && strengthDone.has(s.id)) s.status = 'done';
  // A HYROX simulation or race is done once a HYROX session is recorded that day (update 4, task 6)
  // A short station practice does not count: it has to be a simulation or race, or a custom session with at least
  // four runs and four stations
  const simLike = (h: NonNullable<LogEntry['hyrox']>) => h.mode === 'full' || h.mode === 'half_front' || h.mode === 'half_back' || h.mode === 'race' || h.isRace
    || (h.segments.filter((x) => x.kind === 'run').length >= 4 && h.segments.filter((x) => x.kind === 'station').length >= 4);
  const hyroxDays = new Set((profile.log ?? []).filter((e) => e.kind === 'hyrox' && e.hyrox && simLike(e.hyrox)).map((e) => e.date));
  const hyroxDone = (s: PlannedSession) => !!s.hyrox && ['sim_half', 'sim_full', 'race'].includes(s.hyrox.kind) && hyroxDays.has(s.date);
  for (const s of plan.sessions) if (hyroxDone(s)) s.status = 'done';
  for (const s of plan.sessions) {
    if (s.type === 'rest' || s.date > t || hyroxDone(s)) continue;
    // A run logged against this session ("I've done this run", or "Change plan" on the day) completes it
    const linked = activities.find((a) => a.plannedSessionId === s.id && !used.has(a.id));
    const pick = (linked && unitOf.get(linked.id)) ?? best(s, unitsOn(s.date))
      ?? unitsOn(ymd(addDays(parseYmd(s.date), 1))).find(() => !plan.sessions.some((o) => o.date === ymd(addDays(parseYmd(s.date), 1)) && o.type !== 'rest'));
    // Done needs at least 80% of the planned distance (or time) as well as the right kind of run (update 4). A run
    // the runner linked themselves, or reps they entered, is done as they said.
    const sure = !!pick && (!!linked || repsDone(pick));
    let parts = pick ? [pick] : [];
    const covered = () => (s.distanceM > 0 ? parts.reduce((x, g) => x + g.totalM, 0) / s.distanceM : s.durationS > 0 ? parts.reduce((x, g) => x + g.movingS, 0) / s.durationS : 1);
    if (pick && !sure && covered() < PART_DONE) {
      // Every other run that day counts toward the same planned session, wherever the gaps between them fall
      parts = [pick, ...unitsOn(s.date).filter((g) => g.id !== pick.id && !g.parts.some((a) => a.plannedSessionId && a.plannedSessionId !== s.id))].sort((x, y) => x.parts[0].startTime.localeCompare(y.parts[0].startTime));
    }
    const partly = !!pick && !sure && covered() < PART_DONE;
    if (pick && !linked && !partly && s.date === t && !fits(s, pick)) continue; // wait until the end of the day
    if (pick) {
      for (const g of parts) used.add(g.id);
      const ran = typeOf(pick.main);
      // Work reps entered or confirmed by the runner are the intervals themselves: the session was done as planned,
      // even if the average pace over the whole run (warm-up and jogs included) looks easy
      // The same goes for a run the runner logged by hand against this session ("Log this session", "I've done this
      // run"), with or without rep times. A watch run linked to the session is still judged by what it was.
      const byHand = !!linked && linked.source === 'manual';
      const outcome = repsDone(pick) || byHand ? { status: 'done' as const } : sessionOutcome(s.type, ran);
      const all = parts.flatMap((g) => g.parts);
      s.status = partly ? 'partial' : outcome.status;
      s.partial = partly ? { doneM: all.reduce((x, a) => x + a.distanceM, 0), doneS: all.reduce((x, a) => x + a.movingS, 0), ran } : undefined;
      s.swappedTo = !partly && outcome.status === 'swapped' ? ran : undefined;
      s.completedActivityId = pick.main.id;
      s.completedParts = all.length > 1 ? all.map((a) => a.id) : undefined;
    } else if (s.date < t && s.status === 'planned') {
      s.status = 'missed';
    }
  }

  const upcoming = plan.sessions.filter((s) => s.date >= t && s.status === 'planned');
  const toEasy = (s: PlannedSession, why: string) => {
    if (s.type === 'runwalk' || s.type === 'timetrial') { Object.assign(s, { ...walkSession(s.date, s.phase), id: s.id, purpose: `${why} ${walkSession(s.date, s.phase).purpose}` }); return; }
    const e = easyRun(s.date, Math.max(4, Math.round(s.distanceM / 1000 * 0.8)), s.phase, { paces });
    Object.assign(s, { ...e, id: s.id, title: 'Easy run (adjusted)', purpose: `${why} ${e.purpose}` });
  };

  // 1b) Runs on rest days (or before the plan started this week) still count. If the week would now
  // overshoot its target, the remaining easy runs this week are trimmed, and the change is explained.
  const wkStart = ymd(startOfWeek(today));
  const wkEnd = ymd(addDays(startOfWeek(today), 6));
  // One weekly target everywhere: the sum of this week's sessions (Training and Coach show the same number).
  // Straight after a rebuild there are no automatic cuts: the runner just chose this week.
  const target = Math.round(plan.sessions.filter((s) => s.date >= wkStart && s.date <= wkEnd).reduce((x, s) => x + s.distanceM, 0) / 1000);
  const frozen = !!plan.noAutoAdjustUntil && t < plan.noAutoAdjustUntil;
  const afterLongEasy = (profile.training?.dayAfterLong ?? 'easy') === 'easy';
  const isDayAfterLong = (s: PlannedSession) => plan.sessions.some((o) => o.type === 'long' && o.date === ymd(addDays(parseYmd(s.date), -1)));
  if (target && !frozen) {
    // A plan that starts part-way through this week has a target for the remaining days only, so runs from
    // before it started are left out: counting them made every mid-week plan look over target at once.
    const from = plan.startDate > wkStart ? plan.startDate : wkStart;
    const doneKm = activities.filter((a) => { const d = runDay(a.startTime); return d >= from && d < t; }).reduce((x, a) => x + a.distanceM, 0) / 1000;
    const todayDone = (byDate.get(t) ?? []).reduce((x, a) => x + a.distanceM, 0) / 1000;
    const rest = plan.sessions.filter((s) => s.date >= t && s.date <= wkEnd && s.status === 'planned' && !(s.date === t && todayDone > 0));
    const over = doneKm + todayDone + rest.reduce((x, s) => x + s.distanceM, 0) / 1000 - target;
    const unplanned = activities.filter((a) => { const d = runDay(a.startTime); return d >= from && d < t && !plan.sessions.some((s) => s.date === d && s.type !== 'rest'); });
    const id = `rebalance:${wkStart}:${unplanned.map((a) => a.id).join(',')}`;
    if (over > 3 && unplanned.length && !has(id)) {
      const easy = rest.filter((s) => s.type === 'easy' || s.type === 'recovery').sort((a, b) => b.distanceM - a.distanceM);
      let left = over;
      const notes: string[] = [];
      for (const s of easy) {
        if (left <= 0.5) break;
        const before = s.distanceM / 1000;
        const after = Math.max(0, Math.round((before - left) * 10) / 10);
        // "The day after the long run: Easy run" is the runner's own setting: shorten that run, never remove it
        if (after < 4 && afterLongEasy && isDayAfterLong(s)) { if (before > 4) { const e = easyRun(s.date, 4, s.phase, { paces }); Object.assign(s, { ...e, id: s.id, title: `${s.title} (shortened)` }); notes.push(`${dayLabel(s.date)}: ${before.toFixed(1)} → 4.0 km`); left -= before - 4; } continue; }
        if (after < 4) { Object.assign(s, { ...restDay(s.date, s.phase, 'Rest instead of an easy run, because you have already run extra this week.'), id: s.id }); notes.push(`${dayLabel(s.date)}: ${before.toFixed(1)} km easy → rest`); left -= before; }
        else { const e = easyRun(s.date, after, s.phase, { paces }); Object.assign(s, { ...e, id: s.id, title: `${s.title} (shortened)` }); notes.push(`${dayLabel(s.date)}: ${before.toFixed(1)} → ${after.toFixed(1)} km`); left -= before - after; }
      }
      if (notes.length) log(id, 'rebuilt', `You ran ${unplanned.reduce((x, a) => x + a.distanceM, 0) / 1000 > 0 ? (unplanned.reduce((x, a) => x + a.distanceM, 0) / 1000).toFixed(1) : '0'} km on days with no session planned, so this week was heading ${over.toFixed(0)} km over its ${target} km target. Easy runs adjusted: ${notes.join('; ')}. Key sessions stay as planned.`);
    }
  }

  // 1c) Swapped sessions: a quality session run easy is not added back; say so, and name the next quality session.
  // The entry is rewritten when the facts change (the run is corrected, or another run is linked), never left stale.
  for (const s of plan.sessions.filter((x) => x.status === 'swapped' && daysBetween(parseYmd(x.date), today) <= 3)) {
    const summary = swapLine(s, activities.find((a) => a.id === s.completedActivityId), plan.sessions);
    const old = plan.changes.find((c) => c.id === `swapped:${s.id}`);
    if (old) old.summary = summary; else log(`swapped:${s.id}`, 'easier', summary);
  }

  // 2) Missed sessions
  const recentMissed = plan.sessions.filter((s) => s.status === 'missed' && daysBetween(parseYmd(s.date), today) <= 7);
  for (const s of recentMissed.filter((x) => KEY.includes(x.type) && daysBetween(parseYmd(x.date), today) <= 3)) {
    log(`missed:${s.id}`, 'missed', `You missed ${s.title.toLowerCase()} on ${dayLabel(s.date)}. We will not squeeze it in on top of other sessions: one missed session costs almost nothing, but cramming raises injury risk. The rest of the week stays as planned.`);
  }
  if (recentMissed.length >= 3) {
    const nextWeek = upcoming.filter((s) => daysBetween(today, parseYmd(s.date)) < 7);
    const q = nextWeek.find((s) => ['threshold', 'vo2max', 'tempo', 'hills'].includes(s.type));
    if (q && !has(`missedmany:${q.id}`)) {
      toEasy(q, 'Adjusted after a few missed days.');
      // The time follows the shorter distance, so the pace it shows stays the long-run pace
      for (const s of nextWeek.filter((x) => x.type === 'long')) { const was = s.distanceM; s.distanceM = Math.round(s.distanceM * 0.85 / 1000) * 1000; if (was > 0) s.durationS = Math.round(s.durationS * s.distanceM / was); }
      log(`missedmany:${q.id}`, 'missed', `You missed ${recentMissed.length} sessions in the past week, so this week eases back in: one quality session becomes easy and the long run is about 15% shorter. Coming back gradually is safer than picking up where you left off.`);
    }
  }

  // 3) Harder than planned: an easy day run as tempo or faster, or far longer than planned
  for (const s of plan.sessions.filter((x) => x.status === 'done' && daysBetween(parseYmd(x.date), today) <= 2 && daysBetween(parseYmd(x.date), today) >= 0)) {
    const a = activities.find((x) => x.id === s.completedActivityId);
    if (!a) continue;
    const actualType = typeOf(a);
    // A workout hidden inside an easy day (update 6, D7.1): 2 km or more clearly faster than easy
    const hid = ['easy', 'recovery'].includes(s.type) && ['easy', 'recovery', 'long'].includes(actualType) ? hiddenWork(a, paces) : undefined;
    if (hid && !has(`harder:${s.id}`)) {
      const U = profile.units ?? 'km';
      const race = plan.sessions.find((x) => x.type === 'race' && x.date > s.date && daysBetween(parseYmd(s.date), parseYmd(x.date)) <= 7);
      const soon = upcoming.filter((x) => ['threshold', 'vo2max', 'tempo', 'hills', 'fartlek', 'progression'].includes(x.type) && daysBetween(parseYmd(s.date), parseYmd(x.date)) <= 2);
      soon.forEach((x) => toEasy(x, 'Adjusted because your easy day had fast running in it.'));
      const what = `Your ${dayLabel(s.date)} easy run had ${hiddenLine(hid, U)} in it, so it counts as a hard day.`;
      log(`harder:${s.id}`, 'harder', race
        ? `${what} It is race week: the days up to the race stay easy${soon.length ? `, and ${dayLabel(soon[0].date)}'s session is now an easy run` : ''}, so you start fresh.`
        : soon.length ? `${what} To keep fatigue in check, ${dayLabel(soon[0].date)}'s quality session is now an easy run.`
          : `${what} No change needed, but keep the next two days truly easy.`);
    }
    const ranHard = ['easy', 'recovery'].includes(s.type) && ['tempo', 'threshold', 'vo2max', 'race'].includes(actualType);
    const ranLong = s.distanceM > 0 && a.distanceM > s.distanceM * 1.3 && a.distanceM - s.distanceM > 3000;
    if (ranHard || ranLong) {
      const nextQ = upcoming.find((x) => ['threshold', 'vo2max', 'tempo', 'hills'].includes(x.type) && daysBetween(parseYmd(s.date), parseYmd(x.date)) <= 2);
      if (nextQ && !has(`harder:${s.id}`)) {
        toEasy(nextQ, 'Adjusted because your last run was harder than planned.');
        log(`harder:${s.id}`, 'harder', `Your ${dayLabel(s.date)} run was ${ranHard ? `a ${actualType} effort instead of easy` : `${((a.distanceM - s.distanceM) / 1000).toFixed(0)} km longer than planned`}. To keep fatigue in check, ${dayLabel(nextQ.date)}'s quality session is now an easy run.`);
      } else if (!has(`harder:${s.id}`)) {
        log(`harder:${s.id}`, 'harder', `Your ${dayLabel(s.date)} run was harder than planned. No change needed, but keep the next easy day truly easy.`);
      }
    }
    const ranEasy = ['threshold', 'vo2max', 'tempo'].includes(s.type) && ['easy', 'recovery'].includes(actualType);
    if (ranEasy) log(`easier:${s.id}`, 'easier', `${s.title} on ${dayLabel(s.date)} ended up as an easy run. That is fine occasionally. Your next quality session stays as planned rather than doubling up.`);
  }

  // 3b) Beginners: repeat instead of progressing when a run/walk felt very hard, or after missed sessions
  const doneRW = plan.sessions.filter((x) => x.status === 'done' && (x.type === 'runwalk') && x.date < t).sort((x, y) => y.date.localeCompare(x.date))[0];
  const upcomingRW = upcoming.filter((x) => x.type === 'runwalk');
  const nextRW = upcomingRW[0];
  if (doneRW && nextRW) {
    const fb = feedback.find((f) => f.activityId === doneRW.completedActivityId);
    const veryHard = fb && (fb.feel === 1 || (fb.feel === 2 && (fb.rpe ?? 0) >= 9));
    if (veryHard && !has(`repeat:${doneRW.id}`)) {
      // Hold back the next step up: the next session that would progress repeats this level instead
      const stepUp = upcomingRW.slice(0, 3).find((x) => x.title !== doneRW.title);
      if (stepUp) Object.assign(stepUp, { title: doneRW.title, steps: doneRW.steps, durationS: doneRW.durationS, purpose: `A repeat of an earlier level, because your run on ${dayLabel(doneRW.date)} felt very hard. ${doneRW.purpose}` });
      log(`repeat:${doneRW.id}`, 'harder', `Your run/walk on ${dayLabel(doneRW.date)} felt very hard, so your next sessions stay at this level before moving on. Repeating a step is normal and smart: you will move on when it feels comfortable.`);
    }
  }
  const missedRW = plan.sessions.filter((x) => x.type === 'runwalk' && x.status === 'missed' && daysBetween(parseYmd(x.date), today) <= 10);
  if (missedRW.length >= 2 && nextRW) {
    const id = `missedrw:${missedRW[missedRW.length - 1].id}`;
    const level = doneRW ?? missedRW[0];
    if (!has(id) && level && nextRW.title !== level.title) {
      Object.assign(nextRW, { title: level.title, steps: level.steps, durationS: level.durationS, purpose: `Picking up where you left off. ${level.purpose}` });
      log(id, 'missed', `A couple of sessions did not happen, and that is fine. Your next session picks up at the level you last ran, so you ease back in without a jump.`);
    }
  }

  // What a session was before a temporary change, so "I feel back to normal" can put it back (see restoreAdjusted)
  const keepOriginal = (s: PlannedSession, why: 'adjust' | 'illness') => {
    if (s.adjustedFrom) return;
    s.adjustedFrom = { why, original: { type: s.type, title: s.title, distanceM: s.distanceM, durationS: s.durationS, steps: s.steps, paceTarget: s.paceTarget, purpose: s.purpose, howItHelps: s.howItHelps, focus: s.focus, hrZones: s.hrZones, strength: s.strength, strengthPlan: s.strengthPlan } };
  };
  // 3c) Temporary changes the runner asked for: easier, no pace targets, or travel
  const adj = profile.adjust;
  if (adj && adj.until >= t) {
    const id = `adjust:${adj.kind}:${adj.from}:${adj.until}`;
    const inRange = upcoming.filter((s) => s.date >= adj.from && s.date <= adj.until && s.type !== 'race' && s.type !== 'rest');
    if (!has(id)) {
      for (const s of inRange) {
        keepOriginal(s, 'adjust');
        if (adj.kind === 'easier' && HARDER.includes(s.type)) toEasy(s, 'Easier for a few days, as you asked.');
        if (adj.kind === 'easier' && s.type === 'long') Object.assign(s, { ...easyRun(s.date, Math.max(6, Math.round(s.distanceM / 1000 * 0.7)), s.phase, { paces }), id: s.id, title: 'Long run, easier', type: 'long' });
        if (adj.kind === 'travel') {
          const km = Math.min(s.distanceM / 1000, Math.round(45 * 60 / ((paces.easy[0] + paces.easy[1]) / 2) * 10) / 10);
          Object.assign(s, { ...easyRun(s.date, Math.max(3, km), s.phase, { paces }, { why: 'Travel mode: an easy run of up to 45 minutes, or skip it if the day is too full. Any running keeps your fitness ticking over.' }), id: s.id, title: 'Easy run (travel)' });
        }
        if (adj.kind === 'nopace') {
          s.paceTarget = undefined;
          s.steps = s.steps.map((x) => ({ ...x, pace: undefined, detail: x.detail.replace(/at \d+:\d\d–\d+:\d\d\/km/g, x.kind === 'easy' || x.kind === 'warmup' || x.kind === 'cooldown' ? 'by feel, conversational' : 'by effort').replace(/around \d+:\d\d\/km/g, 'quick and relaxed') }));
          s.purpose = `${s.purpose} Run it by feel for now: no pace targets until ${dayLabel(adj.until)}.`;
        }
      }
      const what = adj.kind === 'easier' ? 'hard sessions are easy runs and long runs are shorter' : adj.kind === 'travel' ? 'sessions are easy runs of up to 45 minutes' : 'sessions have no pace targets: run them by feel';
      log(id, adj.kind === 'easier' ? 'harder' : 'rebuilt', `You asked for ${adj.kind === 'travel' ? 'travel mode' : adj.kind === 'easier' ? 'an easier few days' : 'no pace targets'} from ${dayLabel(adj.from)} to ${dayLabel(adj.until)}, so ${what}. Afterwards the plan picks up where it was, with the first hard session kept a little shorter.`);
      // Guide back: the first hard session after the period is shortened
      const back = upcoming.find((s) => s.date > adj.until && HARDER.includes(s.type));
      if (back && adj.kind !== 'nopace') { back.distanceM = Math.round(back.distanceM * 0.85 / 100) * 100; back.durationS = Math.round(back.durationS * 0.85); back.purpose = `First hard session back: a little shorter than usual. ${back.purpose}`; }
    }
  }

  // 4) Illness
  if (profile.illnessUntil && profile.illnessUntil >= t) {
    const id = `illness:${profile.illnessUntil}`;
    if (!has(id)) {
      for (const s of upcoming) {
        if (s.type !== 'race' && (s.date <= profile.illnessUntil || daysBetween(parseYmd(profile.illnessUntil), parseYmd(s.date)) <= 4)) keepOriginal(s, 'illness');
        if (s.date <= profile.illnessUntil && s.type !== 'race') Object.assign(s, { ...restDay(s.date, s.phase), id: s.id });
        else if (daysBetween(parseYmd(profile.illnessUntil), parseYmd(s.date)) <= 4 && s.type !== 'rest' && s.type !== 'race') toEasy(s, 'Easing back after illness.');
      }
      log(id, 'illness', `You reported feeling unwell. Sessions until ${profile.illnessUntil} are now rest, and the following four days are easy only. If you had a fever or chest symptoms, wait until you have been symptom-free for at least a day before running.`);
    }
  }

  // 5) Pain
  const painFb = feedback.filter((f) => f.pain.some((x) => x.severity >= 2 || /chest|dizz/i.test(x.area)) && daysBetween(new Date(f.loggedAt), today) <= 2);
  for (const f of painFb) {
    const id = `pain:${f.activityId}`;
    if (has(id)) continue;
    const next2 = upcoming.filter((s) => daysBetween(today, parseYmd(s.date)) <= 2 && s.type !== 'rest' && s.type !== 'race');
    next2.forEach((s, i) => (i === 0 ? Object.assign(s, { ...restDay(s.date, s.phase), id: s.id }) : toEasy(s, 'Adjusted because you logged pain.')));
    log(id, 'pain', `You logged ${f.pain.map((x) => x.area.toLowerCase()).join(' and ')} pain, so the next two days are rest and easy running. This is coaching, not medical advice: if pain persists, gets worse or changes how you run, please see a physio or doctor.${f.pain.some((x) => /chest|dizz/i.test(x.area)) ? ' Chest pain, dizziness or fainting need medical advice before you exercise again.' : ''}`);
  }

  // 6) Load spike check on the coming week
  // Compare with the biggest of the last four weeks, so a planned recovery week does not make normal training look like a spike
  const weekTotals = [0, 1, 2, 3].map((w) => activities.filter((a) => { const d = daysBetween(new Date(a.startTime), today); return d >= w * 7 + 1 && d <= w * 7 + 7; }).reduce((x, a) => x + a.distanceM, 0));
  const avgWeek = Math.max(weekTotals.reduce((x, y) => x + y, 0) / 4, Math.max(...weekTotals) * 0.95);
  const comingWeek = plan.sessions.filter((s) => { const d = daysBetween(today, parseYmd(s.date)); return d >= 0 && d < 7 && s.status === 'planned'; });
  // A session the runner edited counts at its planned size: their own change is theirs to make ("this changes this
  // day only"), so it neither sets off the trim nor is trimmed
  const comingKm = comingWeek.reduce((x, s) => x + (s.edited ? s.edited.original.distanceM : s.distanceM), 0);
  if (avgWeek > 5000 && comingKm > avgWeek * 1.3 && !comingWeek.some((s) => s.type === 'race')) {
    const id = `spike:${ymd(startOfWeek(today))}`;
    if (frozen && !has(`${id}:advice`)) {
      // Straight after a rebuild nothing changes on its own: say it, and let the runner decide (update 2, §4)
      log(`${id}:advice`, 'rebuilt', `The next 7 days are ${Math.round(comingKm / 1000)} km against your recent average of ${Math.round(avgWeek / 1000)} km. Jumps above about 30% are linked to higher injury risk. Nothing was changed because you just rebuilt the plan; shorten an easy run from Training if you want to ease in.`);
    } else if (!frozen && !has(id)) {
      const scale = (avgWeek * 1.2) / comingKm;
      for (const s of comingWeek) if ((s.type === 'easy' || s.type === 'long') && !s.edited) {
        const was = s.distanceM;
        s.distanceM = Math.round((s.distanceM * scale) / 1000) * 1000;
        // The time follows the distance, so the pace shown stays inside the session's range
        if (was > 0) s.durationS = Math.round((s.durationS * s.distanceM) / was);
      }
      log(id, 'rebuilt', `The next 7 days were ${Math.round(comingKm / 1000)} km against your recent average of ${Math.round(avgWeek / 1000)} km in your recent big weeks. Jumps above about 30% are linked to higher injury risk, so easy and long runs are trimmed to keep the increase near 20%.`);
    }
  }
  return plan;
}

/** Swap two sessions' dates, or move one onto a rest day. */
/** Days a session can move to: another day in the same week, not in the past. Done sessions stay put. */
export function moveTargets(s: PlannedSession, today: Date): string[] {
  if (s.completedActivityId || s.date < ymd(today)) return [];
  const ws = startOfWeek(parseYmd(s.date));
  return Array.from({ length: 7 }, (_, i) => ymd(addDays(ws, i))).filter((d) => d !== s.date && d >= ymd(today));
}

/** True when moving a hard session to toDate puts it next to another hard day (the runner may still choose to). */
export function moveClash(plan: Plan, s: PlannedSession, toDate: string): boolean {
  // A hard day beside `date`, not counting the two days that trade places
  const hardBeside = (date: string) => [-1, 1].map((d) => ymd(addDays(parseYmd(date), d)))
    .some((x) => x !== s.date && x !== toDate && plan.sessions.some((y) => y.date === x && KEY.includes(y.type)));
  if (KEY.includes(s.type) && hardBeside(toDate)) return true;
  // The session it trades places with: a hard one that lands next to a hard day is the same clash
  const b = plan.sessions.find((y) => y.date === toDate && y.id !== s.id);
  return !!b && KEY.includes(b.type) && hardBeside(s.date);
}

export function moveSession(plan: Plan, sessionId: string, toDate: string): Plan {
  const sessions = plan.sessions.map((s) => ({ ...s }));
  const a = sessions.find((s) => s.id === sessionId);
  if (!a) return plan;
  const b = sessions.find((s) => s.date === toDate);
  const from = a.date;
  a.date = toDate;
  // Back on the day it came from (an Undo): it is no longer "moved"
  if (a.movedFrom === toDate) delete a.movedFrom; else a.movedFrom = from;
  a.status = 'planned'; // a session moved to another day is planned again (even if it was missed)
  if (b) { b.date = from; if (b.movedFrom === from) delete b.movedFrom; else b.movedFrom = toDate; }
  sessions.sort((x, y) => x.date.localeCompare(y.date));
  // Either session, where it now is, hard and next to another hard day
  const clash = (x?: PlannedSession) => !!x && KEY.includes(x.type) && sessions.some((y) => y.id !== x.id && KEY.includes(y.type) && Math.abs(daysBetween(parseYmd(x.date), parseYmd(y.date))) === 1);
  const warn = clash(a) || clash(b);
  return {
    ...plan,
    sessions,
    changes: [...plan.changes, {
      id: uid(), at: new Date().toISOString(), reason: 'moved',
      summary: `Moved ${a.title.toLowerCase()} from ${dayLabel(from)} to ${dayLabel(toDate)}${b ? ` and ${b.title.toLowerCase()} to ${dayLabel(from)}` : ''}.${warn ? ' Two hard sessions are now on back-to-back days, so take the second one a little easier.' : ''}`,
    }],
  };
}

// ---------------------------------------------------------------------------
// Beginner run/walk plan: effort-based (no paces), three days a week with rest between,
// building to 30 minutes of continuous running, then a 5K time trial that unlocks full features.

/** [run seconds, walk seconds, repeats] per week */
const STARTER_LEVELS: [number, number, number][] = [
  [60, 90, 8], [90, 120, 6], [120, 120, 6], [180, 90, 5], [300, 120, 4], [480, 120, 3], [600, 90, 3], [900, 120, 2],
];
const FIRST_STEPS: [number, number, number] = [45, 105, 8];
const fmtS = (sec: number) => (sec % 60 === 0 ? `${sec / 60} min` : sec > 60 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : `${sec} s`);

function walkSession(date: string, phase: Phase): PlannedSession {
  return {
    id: uid(), date, phase, status: 'planned', type: 'recovery', title: 'Easy walk', focus: 'Recovery',
    purpose: 'A gentle 20 to 30 minute walk keeps you moving while your body recovers.',
    howItHelps: 'Recovering well now means you come back stronger.',
    steps: [{ label: '20–30 min walk', detail: 'relaxed pace, stop if anything hurts' }],
    distanceM: 0, durationS: 25 * 60,
  };
}

function runWalkSession(date: string, level: [number, number, number], week: number, weeks: number, phase: Phase): PlannedSession {
  const [run, walk, reps] = level;
  const continuous = reps === 1;
  const main = continuous ? `${fmtS(run)} easy running` : `${reps} x (${fmtS(run)} running + ${fmtS(walk)} walking)`;
  return {
    id: uid(), date, phase, status: 'planned', type: 'runwalk',
    title: continuous ? `Run ${fmtS(run)}` : `Run/walk: ${reps} x ${fmtS(run)}`,
    focus: 'Building up',
    purpose: 'Short running spells with walking breaks let your heart, lungs, muscles and tendons adapt gradually, so you build fitness without getting hurt.',
    howItHelps: `Week ${week} of ${weeks}. You are building to 30 minutes of continuous running.`,
    steps: [
      { label: 'Warm up', detail: '5 min brisk walk' },
      { label: main, detail: 'easy effort: you can talk in full sentences. Slow down if you cannot.' },
      { label: 'Cool down', detail: '5 min easy walk' },
    ],
    distanceM: 0,
    durationS: 600 + reps * run + (reps - 1) * walk,
  };
}

function timeTrialSession(date: string, phase: Phase): PlannedSession {
  return {
    id: uid(), date, phase, status: 'planned', type: 'timetrial', title: 'Your first 5K', focus: 'Fitness test',
    purpose: 'A steady 5 km at a comfortably hard effort. Your time sets your training paces and unlocks race predictions.',
    howItHelps: 'From here Ritmo can build a full plan for a 5K, 10K or longer goal.',
    steps: [
      { label: 'Warm up', detail: '10 min brisk walk with a few short jogs' },
      { label: '5 km steady', detail: 'even effort, comfortably hard. Walk breaks are fine.' },
      { label: 'Cool down', detail: '5–10 min easy walk' },
    ],
    distanceM: 5000, durationS: 40 * 60,
  };
}

/** True when every training day has a rest day before the next one, Sunday to Monday included */
export function daysSpaced(days: number[]): boolean {
  const d = [...new Set(days)].sort((x, y) => x - y);
  return d.every((x, i) => (i + 1 < d.length ? d[i + 1] - x : d[0] + 7 - x) >= 2);
}

/** Pick up to three training days with at least one rest day between them. */
export function pickStarterDays(available: number[]): number[] {
  const days = [...new Set(available)].sort((a, b) => a - b);
  const picked: number[] = [];
  for (const d of days) {
    if (picked.length >= 3) break;
    const prev = picked[picked.length - 1];
    if (prev !== undefined && d - prev < 2) continue;
    if (picked.length === 2 && (picked[0] + 7) - d < 2) continue; // keep Sunday and Monday apart
    picked.push(d);
  }
  if (picked.length < 2) return days.slice(0, Math.min(3, days.length));
  return picked;
}

export function buildStarterPlan(input: { today: Date; profile: Profile; canRun10: boolean; walksRegularly: boolean }): Plan {
  const { today, profile, canRun10, walksRegularly } = input;
  let levels = canRun10 ? STARTER_LEVELS.slice(4) : STARTER_LEVELS;
  if (!canRun10 && !walksRegularly) levels = [FIRST_STEPS, ...levels];
  const days = pickStarterDays(profile.daysAvailable.length ? profile.daysAvailable : [1, 3, 5]);
  // flat list of sessions; the last week is 20, 25 then 30 minutes continuous, then the time trial
  const flat: { make: (date: string, week: number, weeks: number, phase: Phase) => PlannedSession }[] = [];
  for (const lv of levels) for (let i = 0; i < 3; i++) flat.push({ make: (d, w, n, ph) => runWalkSession(d, lv, w, n, ph) });
  for (const min of [20, 25, 30]) flat.push({ make: (d, w, n, ph) => runWalkSession(d, [min * 60, 0, 1], w, n, ph) });
  flat.push({ make: (d, _w, _n, ph) => timeTrialSession(d, ph) });
  const weeks = Math.ceil(flat.length / days.length);

  const sessions: PlannedSession[] = [];
  const start = parseYmd(ymd(today));
  let i = 0;
  let d = start;
  let firstDate: string | undefined;
  while (i < flat.length) {
    const key = ymd(d);
    const dow = weekday(d);
    const week = Math.floor(i / days.length) + 1;
    const phase: Phase = week <= Math.ceil(weeks / 2) ? 'base' : 'build';
    if (days.includes(dow)) {
      sessions.push(flat[i].make(key, week, weeks, phase));
      firstDate ??= key;
      i++;
    } else if (firstDate) {
      sessions.push({ ...restDay(key, phase), purpose: 'Rest days are when your body adapts and gets stronger. A gentle walk is fine.' });
    }
    d = addDays(d, 1);
  }
  const end = sessions[sessions.length - 1].date;
  const mid = sessions.find((x) => x.phase === 'build')?.date ?? end;
  const dayNames = days.map((x) => DAY_NAMES[x]).join(', ').replace(/, ([^,]*)$/, ' and $1');
  const first = levels[0];
  return {
    id: uid(), createdAt: new Date().toISOString(), startDate: firstDate ?? ymd(start), endDate: end,
    phases: [{ phase: 'base', start: firstDate ?? ymd(start), end: ymd(addDays(parseYmd(mid), -1)) }, { phase: 'build', start: mid, end }],
    sessions,
    changes: [{
      id: 'built', at: new Date().toISOString(), reason: 'rebuilt',
      summary: `Built a ${weeks}-week run/walk plan on ${dayNames}. You start with ${first[2]} x ${fmtS(first[0])} of easy running with walking breaks and build to 30 minutes of continuous running, then a 5K at your own pace. Go by feel: you should be able to talk the whole time.`,
    }],
  };
}

/** A key session missed recently that the runner has not dealt with yet */
export function missedKeySession(plan: Plan, today: Date): PlannedSession | undefined {
  const t = ymd(today);
  const wkEnd = ymd(addDays(startOfWeek(today), 6));
  return plan.sessions.filter((s) => s.status === 'missed' && KEY.includes(s.type) && s.type !== 'race' && daysBetween(parseYmd(s.date), today) <= 3 && s.date < t && wkEnd >= s.date
    && !plan.changes.some((c) => c.id === `missed-handled:${s.id}`)).sort((a, b) => b.date.localeCompare(a.date))[0];
}

/**
 * Days a missed key session could move to: later this week, onto an easy or rest day, never next to
 * another hard day, and not in the last two days before a race.
 */
export function missedMoveOptions(plan: Plan, sessionId: string, today: Date): string[] {
  const s = plan.sessions.find((x) => x.id === sessionId);
  if (!s) return [];
  const t = ymd(today);
  const wkEnd = ymd(addDays(startOfWeek(today), 6));
  const race = plan.sessions.find((x) => x.type === 'race');
  const hardOn = (d: string) => plan.sessions.some((x) => x.date === d && x.id !== s.id && KEY.includes(x.type));
  const out: string[] = [];
  for (let d = t; d <= wkEnd; d = ymd(addDays(parseYmd(d), 1))) {
    const on = plan.sessions.find((x) => x.date === d);
    if (on && !['easy', 'recovery', 'rest'].includes(on.type)) continue;
    if (race && daysBetween(parseYmd(d), parseYmd(race.date)) <= 2) continue;
    if (hardOn(ymd(addDays(parseYmd(d), -1))) || hardOn(ymd(addDays(parseYmd(d), 1)))) continue;
    out.push(d);
  }
  return out;
}

/** Record that the runner chose to let a missed session go, so they are not asked again */
export function dropMissed(plan: Plan, sessionId: string, movedFrom?: string): Plan {
  const s = plan.sessions.find((x) => x.id === sessionId);
  if (!s) return plan;
  const summary = movedFrom
    ? `${s.title} moved from ${dayLabel(movedFrom)}, when it was missed, to ${dayLabel(s.date)}, with an easier day either side.`
    : `You let ${s.title.toLowerCase()} on ${dayLabel(s.date)} go. That is fine: one missed session costs almost nothing, and the rest of the week stays as planned.`;
  return { ...plan, changes: [...plan.changes, { id: `missed-handled:${s.id}`, at: new Date().toISOString(), reason: 'missed', summary }] };
}

/** Runs on days with no session planned (rest days, or before the plan started) */
export function isUnplanned(plan: Plan | undefined, date: string): boolean {
  if (!plan) return false;
  const s = plan.sessions.find((x) => x.date === date);
  return !s || s.type === 'rest';
}

export type SwapKind = 'shorter' | 'easy' | 'treadmill' | 'similar' | 'rest';

/** Change one planned session at the runner's request, with the reason logged. */
export function swapSession(plan: Plan, sessionId: string, kind: SwapKind, paces: TrainingPaces): Plan {
  const sessions = plan.sessions.map((s) => ({ ...s }));
  const s = sessions.find((x) => x.id === sessionId);
  if (!s || s.type === 'rest' || s.type === 'race') return plan;
  const before = `${s.title} (${(s.distanceM / 1000).toFixed(1)} km)`;
  if (kind === 'shorter' && s.type === 'runwalk') {
    // Run/walk: fewer repeats (or a shorter run), written into the steps, so the session shown and guided is the
    // shorter one and not only the headline time
    const secs = (t: string) => Number(/(\d+) min/.exec(t)?.[1] ?? 0) * 60 + Number(/(\d+) s\b/.exec(t)?.[1] ?? 0);
    const i = s.steps.findIndex((x) => / running/.test(x.label));
    const m = i >= 0 ? /^(\d+) x \((.+) running \+ (.+) walking\)$/.exec(s.steps[i].label) : null;
    const steps = s.steps.map((x) => ({ ...x }));
    if (m) {
      const n = Math.max(2, Math.round(Number(m[1]) * 0.7)), run = secs(m[2]), walk = secs(m[3]);
      steps[i].label = `${n} x (${m[2]} running + ${m[3]} walking)`;
      Object.assign(s, { steps, durationS: 600 + n * run + (n - 1) * walk, title: `Run/walk: ${n} x ${m[2]} (shorter)` });
    } else if (i >= 0 && secs(s.steps[i].label) > 0) {
      const run = Math.max(300, Math.round((secs(s.steps[i].label) * 0.7) / 60) * 60);
      steps[i].label = `${fmtS(run)} easy running`;
      Object.assign(s, { steps, durationS: 600 + run, title: `Run ${fmtS(run)} (shorter)` });
    } else Object.assign(s, { durationS: Math.round(s.durationS * 0.7), title: `${s.title.replace(/ \(shorter\)$/, '')} (shorter)` });
  } else if (kind === 'shorter') {
    const f = 0.7;
    // The scaled parts say their new distance, in the label and the detail ("1.4 km easy", "last 2.8 km steady")
    s.steps = s.steps.map((x) => {
      if (!(x.kind === 'warmup' || x.kind === 'cooldown' || x.kind === 'easy' || x.kind === 'steady')) return x;
      const km = x.km ? Math.round(x.km * f * 10) / 10 : x.km;
      return { ...x, km, durationS: x.durationS ? Math.round(x.durationS * f) : x.durationS, label: km ? relabelKm(x.label, km) : x.label, detail: km ? relabelKm(x.detail, km) : x.detail };
    });
    s.distanceM = Math.round(s.steps.reduce((a, x) => a + (x.km ?? 0), 0) * 1000) || Math.round(s.distanceM * f);
    s.durationS = Math.round(s.steps.reduce((a, x) => a + (x.durationS ?? 0), 0)) || Math.round(s.durationS * f);
    s.title = `${s.title.replace(/ \(shorter\)$/, '')} (shorter)`;
  } else if (kind === 'rest') {
    Object.assign(s, { ...restDay(s.date, s.phase, 'Swapped to rest because your readiness was low. Recovery today makes the next sessions count.'), id: s.id, title: 'Rest day (swapped)' });
  } else if (kind === 'easy') {
    // A run/walk or time-trial session has no distance to shorten into a continuous run, and a starter plan has no
    // paces yet: "Make it shorter" is the easier option there
    if (s.type === 'runwalk' || s.type === 'timetrial') return plan;
    Object.assign(s, { ...easyRun(s.date, Math.max(4, Math.round(s.distanceM / 1000 * 0.8)), s.phase, { paces }), id: s.id, title: 'Easy run (swapped)' });
  } else if (kind === 'treadmill') {
    s.title = `${s.title.replace(/ \(treadmill\)$/, '')} (treadmill)`;
    // Tapped again: the note is already there
    if (!s.steps.some((x) => x.label === 'Treadmill')) s.steps = [...s.steps, { label: 'Treadmill', detail: 'Set a 1% incline to match outdoor effort. Use the same paces; for reps, change the speed at the start of each rep and give the belt a few seconds to catch up.' }];
  } else {
    // The warm-up and cool-down by what they are, not by position: a treadmill note may be the last step. It stays last.
    const notes = s.steps.filter((x) => !x.kind && x.label === 'Treadmill');
    const body = s.steps.filter((x) => !notes.includes(x));
    const wu = body.find((x) => x.kind === 'warmup') ?? body[0];
    const cd = body.find((x) => x.kind === 'cooldown') ?? body[body.length - 1];
    const alt: Record<string, string> = { threshold: 'vo2max', vo2max: 'threshold', tempo: 'threshold', hills: 'threshold', long: 'long', easy: 'easy', recovery: 'easy' };
    if (s.type === 'threshold' || s.type === 'tempo' || s.type === 'hills') {
      s.title = 'Fartlek: 8 x 2 min'; s.focus = 'Threshold'; s.type = 'threshold';
      s.steps = [wu, { kind: 'work', label: '8 x 2 min comfortably hard', detail: `at about ${pace(paces.threshold[0], 'km', false)}–${pace(paces.threshold[1], 'km', false)}/km, 1 min easy jog between, on any route`, km: Math.round((16 * 60 / ((paces.threshold[0] + paces.threshold[1]) / 2) + 7 * 60 / ((paces.recovery[0] + paces.recovery[1]) / 2)) * 10) / 10, durationS: 16 * 60 + 7 * 60, zones: [4] }, cd, ...notes];
      s.purpose = 'A flexible version of today\'s threshold work that needs no track or measured route.';
    } else if (s.type === 'vo2max') {
      s.title = 'Hill reps: 8 x 90 s'; s.focus = 'Intervals';
      s.steps = [wu, { kind: 'work', label: '8 x 90 s uphill', detail: 'hard but controlled on a steady hill, jog back down', km: Math.round((8 * 90 / ((paces.interval[0] + paces.interval[1]) / 2) * 0.85 + 8 * 90 / ((paces.recovery[0] + paces.recovery[1]) / 2)) * 10) / 10, durationS: 8 * 180, zones: [5] }, cd, ...notes];
      s.purpose = 'Hill reps give a similar VO2 max stimulus with less impact, and work anywhere with a slope.';
    } else {
      s.title = `${s.title.replace(/ \(any route\)$/, '')} (any route)`;
    }
    void alt;
    s.distanceM = Math.round(s.steps.reduce((a, x) => a + (x.km ?? 0), 0) * 1000) || s.distanceM;
    s.durationS = Math.round(s.steps.reduce((a, x) => a + (x.durationS ?? 0), 0)) || s.durationS;
  }
  const after = `${s.title} (${(s.distanceM / 1000).toFixed(1)} km)`;
  return { ...plan, sessions, changes: [...plan.changes, { id: uid(), at: new Date().toISOString(), reason: 'moved', summary: `${dayLabel(s.date)}: ${before} → ${after}, at your request.` }] };
}

/**
 * "I feel back to normal": sessions that were changed because the runner was tired, ill or travelling go back to
 * what they were, from today on. Past days and sessions already done stay as they are. The change is logged, and
 * the earlier change's id is retired so the same request can be made again later.
 */
export function restoreAdjusted(plan: Plan, today: Date, why: 'adjust' | 'illness'): Plan {
  const t = ymd(today);
  let n = 0, first: string | undefined;
  const sessions = plan.sessions.map((s) => {
    if (!s.adjustedFrom || s.adjustedFrom.why !== why) return s;
    const { adjustedFrom, ...rest } = s;
    if (s.date < t || s.status !== 'planned') return rest;
    n++; if (!first || s.date < first) first = s.date;
    return { ...rest, ...adjustedFrom.original };
  });
  const prefix = why === 'adjust' ? 'adjust:' : 'illness:';
  const changes = plan.changes.map((c) => (c.id.startsWith(prefix) && !c.id.endsWith(':undone') ? { ...c, id: `${c.id}:undone` } : c));
  if (!n) return { ...plan, sessions, changes };
  const day = parseYmd(first!).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return { ...plan, sessions, changes: [...changes, { id: uid(), at: new Date().toISOString(), reason: 'rebuilt', summary: `You said you feel back to normal, so ${n === 1 ? `the session on ${day} is` : `${n} sessions from ${day} are`} as planned again.` }] };
}
