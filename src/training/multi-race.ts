// Several races at once (update 6, D5): A (main), B (tune-up), C (training).
// The plan is built backwards from the A race as before. Then each B and C race before it changes only the days
// around itself:
//   B: a mini taper, that week's quality becomes a race-pace sharpener, the long run of that week goes (the one the
//      week before is the long run), the race on its day, recovery days after, and the week's target 25% lower.
//      The next week is the A plan's next week: lost kilometres are not made up.
//   C: the race replaces the nearest quality session that week, the day before and one or two days after are easy,
//      and the week's target stays.
// Clashes are never settled silently: they come back as warnings, with options where there is a choice.
import type { PlannedSession, PlanWeek, Race, RacePriority, SessionStep } from '../lib/types';
import type { TrainingPaces } from './fitness';
import { addDays, daysBetween, distanceLabel, duration, parseYmd, startOfWeek, uid, ymd } from '../lib/format';

const QUALITY = ['threshold', 'vo2max', 'tempo', 'hills', 'fartlek', 'progression', 'timetrial'];
const HARD = [...QUALITY, 'long'];
const mid = (p: [number, number]) => (p[0] + p[1]) / 2;
const r1 = (x: number) => Math.round(x * 10) / 10;

export const isHyroxRace = (r: Pick<Race, 'kind'>) => r.kind === 'hyrox';
/** The running in a race: a HYROX race is 8 km of running, with stations between */
export const raceRunM = (r: Pick<Race, 'kind' | 'distanceM'>) => (isHyroxRace(r) ? 8000 : r.distanceM);
type Size = '5K' | '10K' | 'HM' | 'M';
export const raceSize = (r: Pick<Race, 'kind' | 'distanceM'>): Size => (isHyroxRace(r) ? '10K' : r.distanceM <= 7500 ? '5K' : r.distanceM <= 16000 ? '10K' : r.distanceM <= 30000 ? 'HM' : 'M');
/** Easy days before a B race */
export const MINI_TAPER: Record<Size, number> = { '5K': 3, '10K': 3, HM: 4, M: 7 };
/** Easy days after a B race */
export const RECOVERY: Record<Size, number> = { '5K': 3, '10K': 4, HM: 6, M: 12 };
/** How much lower the week of a B race is */
export const B_WEEK_CUT = 0.25;
/** The taper before an A race, in days (the same as the plan's) */
export const A_TAPER: Record<Size, number> = { '5K': 9, '10K': 10, HM: 12, M: 19 };
/** Two A races closer than this many weeks cannot both be raced at your best */
const A_GAP_WEEKS: Record<Size, number> = { '5K': 4, '10K': 4, HM: 6, M: 10 };

export const raceWordOf = (r: Pick<Race, 'kind' | 'distanceM'>) => (isHyroxRace(r) ? 'HYROX' : distanceLabel(r.distanceM));

export interface RaceOption { label: string; set: { id: string; priority?: RacePriority; asLongRun?: boolean }[] }
export interface RaceWarning { id: string; raceIds: string[]; text: string; options?: RaceOption[] }

/** The A race the plan is built for: the first upcoming one marked A, else the first upcoming race */
export const mainRace = <T extends Pick<Race, 'date' | 'priority'>>(races: T[], today: string): T | undefined => {
  const up = races.filter((r) => r.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  return up.find((r) => r.priority === 'A') ?? up[0];
};

/** How a race is treated in the plan: a B race inside the A race's taper is run as a C race */
export function treatedAs(r: Race, a: Race | undefined): RacePriority | 'long' {
  if (!a || r.id === a.id) return r.priority;
  if (r.asLongRun) return 'long';
  if (r.priority === 'A') return 'B';
  const toA = daysBetween(parseYmd(r.date), parseYmd(a.date));
  if (r.priority === 'B' && toA > 0 && toA <= A_TAPER[raceSize(a)]) return 'C';
  return r.priority;
}

/** Everything that clashes in a list of races, in date order. Shown live under the "Add races" form and on the
 *  season page, and added to the plan's notes. */
export function raceChecks(all: Race[], today: string): RaceWarning[] {
  const races = all.filter((r) => r.date && r.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const out: RaceWarning[] = [];
  const As = races.filter((r) => r.priority === 'A');
  if (races.length && !As.length) out.push({ id: 'no-a', raceIds: [], text: 'Choose one A race: the plan is built towards it.', options: [{ label: `Make ${races[races.length - 1].name || 'the last race'} the A race`, set: [{ id: races[races.length - 1].id, priority: 'A' }] }] });
  // Two A races too close
  for (let i = 1; i < As.length; i++) {
    const a = As[i - 1], b = As[i];
    const weeks = daysBetween(parseYmd(a.date), parseYmd(b.date)) / 7;
    const need = Math.max(A_GAP_WEEKS[raceSize(a)], A_GAP_WEEKS[raceSize(b)]);
    if (weeks < need) out.push({ id: `a-close:${a.id}:${b.id}`, raceIds: [a.id, b.id],
      text: `${a.name} and ${b.name} are ${Math.round(weeks * 7)} days apart: too close to peak for both (${need} weeks is the least for ${raceWordOf(raceSize(a) === 'M' || A_GAP_WEEKS[raceSize(a)] >= A_GAP_WEEKS[raceSize(b)] ? a : b)}).`,
      options: [{ label: `Make ${a.name} a B race`, set: [{ id: a.id, priority: 'B' }] }, { label: `Make ${b.name} a B race`, set: [{ id: b.id, priority: 'B' }] }] });
    else out.push({ id: `a-two:${a.id}:${b.id}`, raceIds: [a.id, b.id], text: `The plan is built for ${a.name} first. After it, rebuild for ${b.name}.` });
  }
  const a = As[0];
  for (const r of races) {
    if (!a || r.id === a.id || r.date >= a.date) continue;
    const toA = daysBetween(parseYmd(r.date), parseYmd(a.date));
    if (toA <= 7) out.push({ id: `last-week:${r.id}`, raceIds: [r.id, a.id], text: `${r.name} is ${toA} day${toA === 1 ? '' : 's'} before ${a.name}. Racing it will cost you there: jog it, or skip it.`, ...(r.priority !== 'C' ? { options: [{ label: 'Make it a C race', set: [{ id: r.id, priority: 'C' as const }] }] } : {}) });
    else if (r.priority === 'B' && toA <= A_TAPER[raceSize(a)]) out.push({ id: `in-taper:${r.id}`, raceIds: [r.id, a.id], text: `${r.name} is inside the taper for ${a.name}, so it is planned as a C race: no extra taper, and easy days after.`, options: [{ label: 'Make it a C race', set: [{ id: r.id, priority: 'C' }] }] });
    if (r.priority === 'B' && !r.asLongRun && raceRunM(r) > raceRunM(a) * 1.5 && raceSize(r) !== raceSize(a)) out.push({ id: `longer:${r.id}`, raceIds: [r.id, a.id],
      text: `${r.name} (${raceWordOf(r)}) is longer than your main race (${raceWordOf(a)}). Racing it needs ${RECOVERY[raceSize(r)]} easy days after, which costs training for ${a.name}.`,
      options: [{ label: 'Race it', set: [{ id: r.id, asLongRun: false }] }, { label: 'Run it as a long run', set: [{ id: r.id, asLongRun: true }] }] });
    if (r.priority === 'B' && raceSize(r) === 'M' && raceSize(a) === 'M') out.push({ id: `two-marathons:${r.id}`, raceIds: [r.id, a.id],
      text: `${r.name} is a marathon ${Math.round(toA / 7)} weeks before ${a.name}. Two marathons that close cannot both be raced: racing the first leaves ${RECOVERY.M} easy days and little time to rebuild.`,
      options: [{ label: 'Run it as a long run', set: [{ id: r.id, asLongRun: true }] }, { label: `Make ${r.name} the A race`, set: [{ id: r.id, priority: 'A' }, { id: a.id, priority: 'B' }] }] });
  }
  // Two races within 6 days
  for (let i = 1; i < races.length; i++) {
    const gap = daysBetween(parseYmd(races[i - 1].date), parseYmd(races[i].date));
    if (gap <= 6 && !out.some((w) => w.id === `last-week:${races[i - 1].id}`)) out.push({ id: `close:${races[i - 1].id}:${races[i].id}`, raceIds: [races[i - 1].id, races[i].id], text: `${races[i - 1].name} and ${races[i].name} are ${gap} day${gap === 1 ? '' : 's'} apart. Race one of them; run the other easy.` });
  }
  return out;
}

/** What is fine about the races, said under the form next to the warnings: "a good tune-up, Ritmo will taper 3 days" */
export function raceNotes(all: Race[], today: string): string[] {
  const a = mainRace(all, today);
  if (!a) return [];
  const warned = new Set(raceChecks(all, today).flatMap((w) => w.raceIds));
  return all.filter((r) => r.id !== a.id && r.date >= today && r.date < a.date && !warned.has(r.id)).sort((x, y) => x.date.localeCompare(y.date)).map((r) => {
    const weeks = Math.round(daysBetween(parseYmd(r.date), parseYmd(a.date)) / 7), as = treatedAs(r, a), size = raceSize(r);
    const name = r.name || `The ${raceWordOf(r)}`;
    return as === 'B' ? `${name} is ${weeks} week${weeks === 1 ? '' : 's'} before ${a.name || 'your main race'}: a good tune-up. Ritmo will taper ${MINI_TAPER[size]} days for it.`
      : as === 'long' ? `${name} is run as a long run ${weeks} week${weeks === 1 ? '' : 's'} before ${a.name || 'your main race'}.`
        : `${name} replaces that week's quality session: no taper.`;
  });
}

/** One line for the race's card on the season page: what it does to the plan */
export function raceEffect(r: Race, a: Race | undefined): string {
  if (a && r.id === a.id) return 'Your main race. The plan is built backwards from this day: build, peak, then the taper.';
  if (a && r.date > a.date) return `After ${a.name}. It is planned when you rebuild after your main race.`;
  const as = treatedAs(r, a), size = raceSize(r);
  if (as === 'long') return 'Run as a long run at an easy effort: no taper, and an easy day after.';
  if (as === 'C') return `A training race: it replaces that week's quality session. Easy the day before and ${size === '5K' ? 'the day' : 'two days'} after, no taper, and the week's distance stays.${r.priority === 'B' ? ' (Planned as a C race: it is inside your main race\'s taper.)' : ''}`;
  return `A tune-up race: ${MINI_TAPER[size]} easy days before, with a short race-pace session earlier that week. ${RECOVERY[size]} easy days after, and that week is ${Math.round(B_WEEK_CUT * 100)}% lighter.`;
}

// ---------------------------------------------------------------- The plan

interface Ctx { paces: TrainingPaces; easy: (date: string, km: number, phase: PlannedSession['phase'], why: string, title?: string) => PlannedSession; rest: (date: string, phase: PlannedSession['phase'], why: string) => PlannedSession }
export interface RaceChange { raceId: string; summary: string }

/** The pace to practise for a race: the goal pace when there is one, otherwise from the runner's fitness */
function racePace(r: Race, paces: TrainingPaces): [number, number] {
  if (r.goalS && !isHyroxRace(r)) { const p = r.goalS / (r.distanceM / 1000); return [Math.round(p - 2), Math.round(p + 2)]; }
  const size = raceSize(r);
  return size === '5K' ? paces.interval : size === '10K' ? [paces.threshold[0] - 4, paces.threshold[0] + 2] : size === 'HM' ? [paces.threshold[1], paces.threshold[1] + 8] : paces.marathon;
}
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function sharpener(x: PlannedSession, r: Race, paces: TrainingPaces): PlannedSession {
  const size = raceSize(r), P = racePace(r, paces);
  const [n, repKm] = size === 'HM' || size === 'M' ? [3, 2] : [4, 1];
  const jogKm = 0.4, wu = 2, cd = 1.5;
  const workKm = n * repKm + (n - 1) * jogKm;
  const workS = Math.round(n * repKm * mid(P) + (n - 1) * jogKm * mid(paces.recovery));
  const steps: SessionStep[] = [
    { kind: 'warmup', label: 'Warm up', detail: 'easy running, then 4 relaxed strides', km: wu, durationS: Math.round(wu * mid(paces.easy)), pace: paces.easy },
    { kind: 'work', label: `${n} x ${repKm} km at ${raceWordOf(r)} pace`, detail: `${fmt(P[0])}–${fmt(P[1])}/km, 2 min easy jog between. Controlled: finish feeling you could do two more.`, km: r1(workKm), durationS: workS, pace: P, zones: [4] },
    { kind: 'cooldown', label: 'Cool down', detail: 'easy running', km: cd, durationS: Math.round(cd * mid(paces.easy)), pace: paces.easy },
  ];
  const km = wu + workKm + cd;
  return { ...x, type: size === '5K' ? 'vo2max' : 'threshold', title: `Race-pace sharpener: ${n} x ${repKm} km`, focus: 'Race pace',
    purpose: `A short session at the pace of ${r.name}: it wakes the legs up without tiring them before the race.`, howItHelps: 'You arrive knowing exactly what race pace feels like.',
    steps, distanceM: Math.round(km * 1000), durationS: steps.reduce((t, s) => t + (s.durationS ?? 0), 0), paceTarget: { minSPerKm: P[0], maxSPerKm: P[1] }, hrZones: [4],
    forRace: { id: r.id, name: r.name, priority: 'B', what: 'sharpener' } };
}

function raceSession(x: PlannedSession, r: Race, as: 'B' | 'C' | 'long', paces: TrainingPaces): PlannedSession {
  const runM = raceRunM(r);
  const est = Math.round(r.goalS ?? (isHyroxRace(r) ? 90 * 60 : (runM / 1000) * (as === 'long' ? mid(paces.long) : mid(racePace(r, paces)))));
  const base = { id: x.id, date: x.date, phase: x.phase, status: 'planned' as const, strengthPlan: undefined };
  if (as === 'long') return { ...base, type: 'long', title: `${r.name} as a long run`, focus: 'Long run', purpose: `${r.name}, run at long-run effort, not raced: the distance is the training.`, howItHelps: 'A long run with company and drinks on the course, without the cost of racing it.',
    steps: [{ kind: 'easy', label: 'Long run', detail: `${distanceLabel(r.distanceM)} at an easy, steady effort. Let people go at the start.`, km: runM / 1000, durationS: est, pace: paces.long }], distanceM: runM, durationS: est, paceTarget: { minSPerKm: paces.long[0], maxSPerKm: paces.long[1] },
    forRace: { id: r.id, name: r.name, priority: r.priority === 'C' ? 'C' : 'B', what: 'race' } };
  return { ...base, type: 'race', title: r.name, focus: as === 'B' ? 'Tune-up race' : 'Training race', ...(isHyroxRace(r) ? { hyrox: { kind: 'race' as const } } : {}),
    purpose: as === 'B' ? 'A tune-up race: run it hard. It is practice for race day and a check on your fitness.' : 'A training race: a hard session with a number on, not an all-out effort.',
    howItHelps: as === 'B' ? 'Your result updates your paces for the rest of the plan.' : 'Race practice without the cost of a taper.',
    steps: [{ kind: 'work', label: 'Race', detail: `${raceWordOf(r)}${r.goalS ? `, goal ${duration(r.goalS)}` : ''}`, km: runM / 1000, durationS: est }], distanceM: runM, durationS: est,
    forRace: { id: r.id, name: r.name, priority: as, what: 'race' } };
}

/**
 * Lays the B and C races over a plan built for the A race. `sessions` and `weeks` are changed in place; only the
 * days around each race are touched. Returns one Plan changes entry per race, and the warnings.
 */
export function applyRaces(o: { sessions: PlannedSession[]; weeks?: PlanWeek[]; others: Race[]; aRace?: Race; today: string } & Ctx): { changes: RaceChange[]; warnings: string[] } {
  const { sessions, weeks, aRace, paces } = o;
  const changes: RaceChange[] = [];
  const at = (date: string) => sessions.findIndex((x) => x.date === date);
  const tag = (r: Race, as: 'B' | 'C', what: NonNullable<PlannedSession['forRace']>['what'], was?: string) => ({ id: r.id, name: r.name, priority: as, what, ...(was ? { was } : {}) });
  const others = o.others.filter((r) => !aRace || r.date < aRace.date).sort((a, b) => a.date.localeCompare(b.date));
  const dayName = (d: string) => parseYmd(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  for (const r of others) {
    const i = at(r.date);
    if (i < 0 || sessions[i].type === 'race') continue;
    const as = treatedAs(r, aRace);
    const size = raceSize(r);
    const keep = (j: number, s: PlannedSession) => { sessions[j] = { ...s, id: sessions[j].id, strengthPlan: s.type === 'rest' || s.type === 'race' ? undefined : sessions[j].strengthPlan }; };
    const easy = (j: number, why: string, what: 'taper' | 'recovery' | 'easy', share = 0.7, cap = 10) => {
      const x = sessions[j];
      if (!x || x.type === 'rest' || x.type === 'race' || x.forRace?.what === 'race') return false;
      if (!HARD.includes(x.type) && what !== 'recovery') return false;
      const km = HARD.includes(x.type) ? Math.max(3, Math.min(cap, (x.distanceM / 1000) * share)) : Math.max(3, Math.min(cap, x.distanceM / 1000));
      keep(j, { ...o.easy(x.date, r1(km), x.phase, why), forRace: tag(r, as === 'long' ? 'B' : as === 'A' ? 'B' : as, what, HARD.includes(x.type) ? x.title : undefined) });
      return true;
    };
    const wkStart = ymd(startOfWeek(parseYmd(r.date)));
    const wkEnd = ymd(addDays(parseYmd(wkStart), 6));
    const inWeek = (x: PlannedSession) => x.date >= wkStart && x.date <= wkEnd;

    if (as === 'long') {
      keep(i, raceSession(sessions[i], r, 'long', paces));
      // The week's own long run goes: this is it
      sessions.forEach((x, j) => { if (j !== i && inWeek(x) && x.type === 'long') easy(j, `${r.name} is this week's long run.`, 'easy', 0.5, 12); });
      easy(i - 1, `Easy the day before ${r.name}.`, 'easy');
      easy(i + 1, `Easy the day after ${r.name}.`, 'recovery', 0.6, 8);
      changes.push({ raceId: r.id, summary: `${r.name} on ${dayName(r.date)} is run as a long run, not raced: it replaces that week's long run, with an easy day either side. No taper.` });
      continue;
    }

    if (as === 'C') {
      // The race replaces the nearest quality session that week
      const q = sessions.map((x, j) => ({ x, j })).filter(({ x, j }) => j !== i && inWeek(x) && QUALITY.includes(x.type) && x.date >= o.today)
        .sort((a, b) => Math.abs(a.j - i) - Math.abs(b.j - i))[0];
      const wasQuality = QUALITY.includes(sessions[i].type);
      keep(i, raceSession(sessions[i], r, 'C', paces));
      let replaced = wasQuality ? 'that day\'s session' : '';
      if (!wasQuality && q) { const title = q.x.title; easy(q.j, `${r.name} is this week's hard session, so this one is easy.`, 'easy', 1, 14); replaced = `${title.split(':')[0].toLowerCase()} on ${dayName(q.x.date).split(' ')[0]}`; }
      easy(i - 1, `Easy the day before ${r.name}.`, 'easy');
      easy(i + 1, `Easy the day after ${r.name}, to recover.`, 'recovery', 0.7, 10);
      if (size !== '5K') easy(i + 2, `Easy two days after ${r.name}.`, 'easy');
      changes.push({ raceId: r.id, summary: `${r.name} on ${dayName(r.date)} is a training race${r.priority === 'B' ? ' (planned as a C race, because it is inside your main race\'s taper)' : ''}: it replaces ${replaced || 'a session'} that week. Easy the day before and ${size === '5K' ? 'the day' : 'two days'} after, no taper, and the week's distance stays as it was.` });
      continue;
    }

    // ---- B race
    const taper = MINI_TAPER[size], rec = RECOVERY[size];
    keep(i, raceSession(sessions[i], r, 'B', paces));
    // The sharpener: the last quality session of the 7 days before, at least 3 days out; any other hard session in
    // the mini taper, and that week's long run, become easy
    const before = sessions.map((x, j) => ({ x, j })).filter(({ x, j }) => j < i && i - j <= 7 && x.date >= o.today);
    const sharp = before.filter(({ x, j }) => QUALITY.includes(x.type) && i - j >= 3).sort((a, b) => b.j - a.j)[0];
    if (sharp) { const was = sessions[sharp.j].title; const sh = sharpener(sessions[sharp.j], r, paces); keep(sharp.j, { ...sh, forRace: { ...sh.forRace!, was } }); }
    for (const { x, j } of before) {
      if (sharp && j === sharp.j) continue;
      if (i - j <= taper) easy(j, i - j === 1 ? `Easy the day before ${r.name}.` : `Mini taper for ${r.name}: ${taper} easy days before.`, 'taper', i - j === 1 ? 0.5 : 0.7, i - j === 1 ? 6 : 10);
      else if (x.type === 'long' && inWeek(x)) easy(j, `No long run in the week of ${r.name}: last week's was the long run.`, 'taper', 0.6, 12);
      else if (QUALITY.includes(x.type) && inWeek(x)) easy(j, `One hard session is enough in the week of ${r.name}.`, 'taper');
    }
    // After: the day after is rest, or very easy; then easy days
    let recDays = 0;
    for (let k = 1; k <= rec; k++) {
      const j = i + k, x = sessions[j];
      if (!x || x.type === 'race' || x.forRace?.what === 'race') break;
      recDays++;
      if (x.type === 'rest') continue;
      if (k === 1 && size !== '5K') { keep(j, { ...o.rest(x.date, x.phase, `Rest after ${r.name}: a walk if you like.`), forRace: tag(r, 'B', 'recovery') }); continue; }
      easy(j, `Recovery after ${r.name}: easy running only for ${rec} days.`, 'recovery', k <= 2 ? 0.5 : 0.7, k <= 2 ? 6 : 10);
    }
    // The week of the race: 25% under its target. Easy runs give way first; the race and the sharpener stay.
    const w = weeks?.find((x) => x.start === wkStart);
    let cutTo: number | undefined;
    if (w) {
      cutTo = r1(w.targetKm * (1 - B_WEEK_CUT));
      const wk = sessions.map((x, j) => ({ x, j })).filter(({ x }) => inWeek(x));
      const total = () => wk.reduce((t, { j }) => t + sessions[j].distanceM / 1000 + (sessions[j].second?.distanceM ?? 0) / 1000, 0);
      const soft = wk.filter(({ j }) => j !== i && sessions[j].type === 'easy' && sessions[j].date >= o.today);
      for (let pass = 0; pass < 6 && total() > cutTo + 0.3 && soft.length; pass++) {
        const over = total() - cutTo, room = soft.reduce((t, { j }) => t + Math.max(0, sessions[j].distanceM / 1000 - 3), 0);
        if (room <= 0.05) break;
        const f = Math.min(1, over / room);
        for (const { j } of soft) {
          const x = sessions[j], km = x.distanceM / 1000, next = r1(Math.max(3, km - (km - 3) * f));
          if (next < km - 0.05) keep(j, { ...o.easy(x.date, next, x.phase, x.forRace ? x.purpose.split('. ')[0] + '.' : `A lighter week around ${r.name}.`, x.title), forRace: x.forRace ?? tag(r, 'B', 'easy'), second: undefined });
        }
      }
      // A second run the same day goes this week
      for (const { j } of wk) if (sessions[j].second && total() > cutTo + 0.3) sessions[j] = { ...sessions[j], second: undefined, forRace: sessions[j].forRace ?? tag(r, 'B', 'easy') };
      w.targetKm = Math.round(Math.min(cutTo, total()));
    }
    // The weeks the recovery reaches into: their target is what is left in them (nothing is made up later)
    if (weeks) for (const wn of weeks) {
      if (wn.start <= wkStart || wn.start > ymd(addDays(parseYmd(r.date), rec))) continue;
      const end = ymd(addDays(parseYmd(wn.start), 6));
      const sum = sessions.filter((x) => x.date >= wn.start && x.date <= end).reduce((t, x) => t + x.distanceM / 1000 + (x.second?.distanceM ?? 0) / 1000, 0);
      if (sum < wn.targetKm) wn.targetKm = Math.round(sum);
    }
    changes.push({ raceId: r.id, summary: `${r.name} on ${dayName(r.date)} is a tune-up race: ${taper} easy days before${sharp ? `, with a race-pace sharpener on ${dayName(sharp.x.date).split(' ')[0]}` : ''}, and ${recDays} easy day${recDays === 1 ? '' : 's'} after. That week is about ${Math.round(B_WEEK_CUT * 100)}% lighter${cutTo ? ` (${Math.round(cutTo)} km)` : ''} and has no long run. The following weeks are as planned: the kilometres are not made up.` });
  }
  const warnings = raceChecks([...(aRace ? [aRace] : []), ...o.others], o.today).map((w) => w.text);
  return { changes, warnings };
}

export const newRaceId = uid;
