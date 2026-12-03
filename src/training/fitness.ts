// Fitness model: VDOT (Daniels/Gilbert), race predictions, training paces and heart-rate zones.
import type { Activity, Profile, Race } from '../lib/types';
import { distanceLabel, duration, shortDate, runDay } from '../lib/format';
import { effortOf } from './derive';

/** Oxygen cost of running at v metres/minute */
const vo2AtV = (v: number) => -4.6 + 0.182258 * v + 0.000104 * v * v;
/** Fraction of VO2max sustainable for t minutes */
const pctMax = (t: number) => 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);

export function vdotFromPerformance(distanceM: number, timeS: number): number {
  const t = timeS / 60;
  const v = distanceM / t;
  return vo2AtV(v) / pctMax(t);
}

/** Predict race time (s) for a distance given VDOT, by bisection */
export function predictTime(vdot: number, distanceM: number): number {
  let lo = distanceM / 400; // 400 m/min — far too fast
  let hi = distanceM / 60; // 60 m/min — walking
  lo *= 60;
  hi *= 60;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (vdotFromPerformance(distanceM, mid) > vdot) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Velocity (m/min) at which oxygen cost equals the given VO2 */
const vAtVo2 = (vo2: number) => {
  const a = 0.000104, b = 0.182258, c = -(4.6 + vo2);
  return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
};
const paceAtPct = (vdot: number, pct: number) => 60000 / vAtVo2(vdot * pct); // s per km

export interface TrainingPaces {
  easy: [number, number]; // s/km fast, slow
  recovery: [number, number];
  long: [number, number];
  marathon: [number, number];
  threshold: [number, number];
  interval: [number, number];
  repetition: [number, number];
}

export function trainingPaces(vdot: number): TrainingPaces {
  const mp = predictTime(vdot, 42195) / 42.195;
  const rep = predictTime(vdot, 1609.344) / 1.609344;
  return {
    // Easy running sits well below marathon effort (Daniels' tables): about 59–68% of VO2max
    easy: [paceAtPct(vdot, 0.68), paceAtPct(vdot, 0.59)],
    recovery: [paceAtPct(vdot, 0.58), paceAtPct(vdot, 0.53)],
    long: [paceAtPct(vdot, 0.69), paceAtPct(vdot, 0.6)],
    marathon: [mp - 4, mp + 4],
    threshold: [paceAtPct(vdot, 0.885), paceAtPct(vdot, 0.855)],
    interval: [paceAtPct(vdot, 0.985), paceAtPct(vdot, 0.955)],
    repetition: [rep - 3, rep + 3],
  };
}

/** Fastest time over `distanceM` inside a stream (sliding window, linear interpolation) */
export { bestEffort, cleanStreams } from './derive-core';

export interface HrSetup {
  max: number;
  rest: number;
  estimated: boolean;
}

export function hrSetup(profile: Profile, activities: Activity[], today = new Date()): HrSetup {
  if (profile.maxHr) return { max: profile.maxHr, rest: profile.restHr ?? 52, estimated: !profile.restHr };
  const recent = activities
    .filter((a) => a.maxHr && new Date(a.startTime).getTime() > today.getTime() - 730 * 86400000)
    .map((a) => a.maxHr!)
    .sort((a, b) => b - a);
  if (recent.length >= 5) return { max: recent[Math.min(2, recent.length - 1)], rest: profile.restHr ?? 52, estimated: true };
  const age = profile.birthYear ? today.getFullYear() - profile.birthYear : 40;
  return { max: Math.round(208 - 0.7 * age), rest: profile.restHr ?? 55, estimated: true };
}

export interface HrCheck {
  /** Why the zones look wrong, in plain words */
  reason: string;
  /** A max HR read from the runner's hardest efforts in the last 12 months, to suggest (never applied without asking) */
  suggestedMax?: number;
}

/**
 * Heart-rate settings that make easy runs look hard: a run recorded above the set max, or several easy-paced runs
 * averaging Z3 or more. Then the zones (not the runner) are the likely problem.
 */
export function hrCheck(activities: Activity[], hr: HrSetup, easyPaceFast: number, today = new Date()): HrCheck | undefined {
  const zones = hrZones(hr);
  const z3 = zones[2].min;
  const since = today.getTime() - 56 * 86400000, yearAgo = today.getTime() - 365 * 86400000;
  const recent = activities.filter((a) => new Date(a.startTime).getTime() >= since);
  const over = recent.filter((a) => a.maxHr && a.maxHr > hr.max + 1).sort((a, b) => (b.maxHr ?? 0) - (a.maxHr ?? 0));
  const easyPaced = recent.filter((a) => a.avgHr && a.distanceM >= 3000 && a.movingS / (a.distanceM / 1000) >= easyPaceFast);
  const easyHot = easyPaced.filter((a) => a.avgHr! >= z3);
  // Suggest the second-highest max HR of the year (one spike from a loose strap is ignored)
  const peaks = activities.filter((a) => a.maxHr && new Date(a.startTime).getTime() >= yearAgo).map((a) => a.maxHr!).sort((a, b) => b - a);
  const suggestedMax = peaks.length >= 2 && peaks[1] > hr.max ? peaks[1] : undefined;
  if (over.length) return { reason: `A recent run recorded ${over[0].maxHr} bpm, above your max of ${hr.max}.`, suggestedMax };
  if (easyHot.length >= 3 && easyHot.length >= easyPaced.length / 2) return { reason: `${easyHot.length} of your last ${easyPaced.length} easy-paced runs averaged Z3 or higher.`, suggestedMax };
  return undefined;
}

/** Five zones on heart-rate reserve (Karvonen). Returns lower bounds Z1..Z5 and the ceiling. */
export function hrZones(hr: HrSetup): { zone: number; min: number; max: number }[] {
  const r = hr.max - hr.rest;
  const b = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0].map((p) => Math.round(hr.rest + p * r));
  return [1, 2, 3, 4, 5].map((z) => ({ zone: z, min: b[z - 1], max: b[z] }));
}

export function zoneOf(hrValue: number, zones: { zone: number; min: number; max: number }[]): number {
  if (hrValue < zones[0].min) return 1;
  for (const z of zones) if (hrValue < z.max) return z.zone;
  return 5;
}

export const ZONE_NAMES = ['Recovery', 'Easy', 'Tempo', 'Threshold', 'VO2 max'];

export interface FitnessEstimate {
  vdot: number;
  basedOn: string; // plain-English source
  date: string;
  confidence: 'high' | 'medium' | 'low';
}

const EFFORT_DISTANCES = [5000, 10000, 21097.5];
/** Distances people race, for spotting races in imported files (which rarely say "race") */
const RACE_DISTANCES_M = [3000, 5000, 8000, 10000, 15000, 16093.4, 21097.5, 42195];
// Race words in English, Italian and Maltese (race, gara, maratona, mezza, tiġrija), plus race distances in names
const RACE_NAME = /\b(race|racing|parkrun|gara|corsa campestre|maratona|mezza|marathon|half|10 ?k|5 ?k|xc|cross country|championships?|tiġrija|tigrija)\b/i;

/** Why a run counts as a race for labels (not for fitness): the runner said so, or its name or calendar says so.
 *  Hard heart rate alone is not enough to call a run a race in what the runner sees. */
export function raceEvidence(a: Activity, races: Race[] = []): 'confirmed' | 'name' | 'calendar' | undefined {
  if (a.isRace) return 'confirmed';
  if (a.notRace) return undefined;
  if (!raceDistanceOf(a.distanceM) && a.distanceM < 3000) return undefined;
  const day = runDay(a.startTime);
  if (races.some((r) => r.date === day && Math.abs(r.distanceM - a.distanceM) / r.distanceM <= 0.1)) return 'calendar';
  if (RACE_NAME.test(a.name) && raceDistanceOf(a.distanceM)) return 'name';
  return undefined;
}

/** The standard race distance a run matches (GPS distances are allowed about 4% either way), if any */
export function raceDistanceOf(distanceM: number): number | undefined {
  return RACE_DISTANCES_M.find((d) => Math.abs(distanceM - d) / d <= 0.04);
}

/**
 * Whether a run was very probably a race or all-out effort, so it counts at full value for fitness.
 * Imported files almost never carry a race flag, so this looks at distance, effort, name and saved races.
 */
export function likelyRace(a: Activity, hr: HrSetup, races: Race[] = []): boolean {
  if (a.isRace || a.isTimeTrial) return true;
  if (a.notRace) return false;
  const d = raceDistanceOf(a.distanceM);
  if (!d) return false;
  const day = runDay(a.startTime);
  if (races.some((r) => r.date === day && Math.abs(r.distanceM - a.distanceM) / r.distanceM <= 0.08)) return true;
  if (RACE_NAME.test(a.name)) return true;
  // Hard all the way: average heart rate at or above about 85% of heart-rate reserve over a race distance
  return !!a.avgHr && a.avgHr >= hr.rest + 0.85 * (hr.max - hr.rest);
}

/**
 * The one time a race counts as, everywhere (update 4): the whole run's time, rounded to the second, when the run is
 * the race distance (within 2% under to 5% over). Personal bests, the plan note and the Coach all quote this, so a
 * 5K never shows as 15:53 in one place and 15:52 in another.
 */
export function officialTimeS(a: Pick<Activity, 'distanceM' | 'durationS' | 'movingS'>, m: number): number | undefined {
  return a.distanceM >= m * 0.98 && a.distanceM <= m * 1.05 ? Math.round(a.durationS || a.movingS) : undefined;
}

/** The time to quote for an all-out run in notes: the official time when the run was the race distance without real
 *  stops (so it matches the personal best to the second); otherwise the moving time scaled to the distance */
const quotedTimeS = (a: Pick<Activity, 'distanceM' | 'durationS' | 'movingS'>, m: number): number => {
  const official = officialTimeS(a, m);
  return official !== undefined && official - a.movingS <= 5 ? official : a.movingS * (m / a.distanceM);
};

const GENERIC_NAME = /^(run|running|morning run|afternoon run|evening run|lunch run|night run|corsa|activity)$/i;
const effortLabel = (a: Activity, distanceM: number, timeS: number, when: string) =>
  `your ${a.name && !GENERIC_NAME.test(a.name.trim()) ? a.name : distanceLabel(distanceM).replace(/^\w/, (c) => c.toLowerCase())} in ${duration(timeS)} on ${when}`;

/**
 * Estimate VDOT at a given date from the previous 120 days, using the best performance weighted by how
 * recent it is. Races (including ones recognised from imported files) count fully; hard training efforts
 * are discounted because they are rarely all-out.
 */
export function estimateFitness(activities: Activity[], hr: HrSetup, at = new Date(), races: Race[] = []): FitnessEstimate | undefined {
  const from = at.getTime() - 120 * 86400000;
  let best: FitnessEstimate | undefined;
  for (const a of activities) {
    const t = new Date(a.startTime).getTime();
    if (t < from || t > at.getTime() || a.distanceM < 3000) continue;
    const hardHr = a.avgHr ? a.avgHr >= hr.rest + 0.82 * (hr.max - hr.rest) : false;
    const allOut = likelyRace(a, hr, races);
    const when = shortDate(new Date(a.startTime));
    const candidates: { v: number; label: string; allOut: boolean }[] = [];
    if (allOut) candidates.push({ v: vdotFromPerformance(a.distanceM, a.movingS), label: a.isTimeTrial ? `your time trial on ${when}` : effortLabel(a, raceDistanceOf(a.distanceM) ?? a.distanceM, quotedTimeS(a, raceDistanceOf(a.distanceM) ?? a.distanceM), when), allOut: true });
    {
      for (const d of EFFORT_DISTANCES) {
        const e = effortOf(a, d);
        if (e) candidates.push({ v: vdotFromPerformance(d, e) * (allOut ? 1 : 0.965), label: `a ${d / 1000} km effort on ${when}`, allOut: !!allOut });
      }
    }
    if (!allOut && hardHr) candidates.push({ v: vdotFromPerformance(a.distanceM, a.movingS) * 0.97, label: `your hard run on ${when}`, allOut: false });
    for (const c of candidates) {
      // Results stay at full value for 60 days, then fade by about 1% a month as fitness may have changed
      const ageDays = (at.getTime() - t) / 86400000;
      const v = c.v * (1 - 0.01 * (Math.max(0, ageDays - 60) / 30));
      // Prefer the all-out result when a training segment of the same run scores higher
      if (!best || v > best.vdot + 0.05) {
        best = { vdot: v, basedOn: c.label, date: runDay(a.startTime), confidence: c.allOut ? 'high' : 'medium' };
      }
    }
  }
  if (!best) {
    // fall back to average easy running: easy pace ~ 70% VO2max
    const easy = activities
      // Only runs up to the day asked about: a month before the runner's first run has no estimate
      .filter((a) => { const t = new Date(a.startTime).getTime(); return t > from && t <= at.getTime() && a.distanceM >= 1500 && a.movingS >= 600; })
      .map((a) => a.movingS / (a.distanceM / 1000));
    if (!easy.length) return undefined;
    easy.sort((a, b) => a - b);
    const median = easy[Math.floor(easy.length / 2)];
    const v = 60000 / median;
    return { vdot: vo2AtV(v) / 0.7, basedOn: 'your typical easy pace', date: new Date(at).toISOString().slice(0, 10), confidence: 'low' };
  }
  return best;
}

/** Fastest time over a distance in the last `days` days: whole runs of that distance (scaled) and best efforts inside runs. */
export function recentBest(activities: Activity[], distanceM: number, at = new Date(), days = 56): { timeS: number; date: string } | undefined {
  const from = at.getTime() - days * 86400000;
  let best: { timeS: number; date: string } | undefined;
  for (const a of activities) {
    const t = new Date(a.startTime).getTime();
    if (t < from || t > at.getTime()) continue;
    const times: number[] = [];
    if (Math.abs(a.distanceM - distanceM) / distanceM <= 0.04) times.push(a.movingS * (distanceM / a.distanceM));
    { const e = effortOf(a, distanceM); if (e) times.push(e); }
    for (const x of times) if (!best || x < best.timeS) best = { timeS: x, date: runDay(a.startTime) };
  }
  return best;
}

/** Race prediction: from fitness, but never slower than something the runner has actually run in the last 8 weeks. */
export function predictRace(vdot: number, distanceM: number, activities: Activity[], at = new Date()): { timeS: number; fromRecentBest?: { timeS: number; date: string } } {
  let model = predictTime(vdot, distanceM);
  // The estimate for a distance matches the race it is based on (update 6, D7.6): GPS reads a 5K as 4.98 or 5.02 km,
  // which moved the estimate a second or two off the official time (15:55 beside a 15:53 race). A race or time trial
  // at this distance in the last 120 days, within 1.5% of the model, is the estimate.
  const from = at.getTime() - 120 * 86400000;
  for (const a of activities) {
    if (!a.isRace && !a.isTimeTrial) continue;
    const t = new Date(a.startTime).getTime();
    if (t < from || t > at.getTime()) continue;
    const official = officialTimeS(a, distanceM);
    if (official && official < model && model <= official * 1.015) model = official;
  }
  const pb = recentBest(activities, distanceM, at);
  return pb && pb.timeS < model ? { timeS: pb.timeS, fromRecentBest: pb } : { timeS: model };
}
