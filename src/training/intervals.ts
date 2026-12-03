// Splitting a run into intervals (update 2, §2 Intervals). The rules, in order:
//   1. workout steps from the watch (laps marked warm up / active / rest / cool down in the file)
//   2. manual laps from the watch (laps of uneven length; even 1 km or 1 mile laps are auto-laps, not reps)
//   3. reps the runner entered by hand
//   4. reps found automatically in the pace stream: stretches of at least 15 s clearly faster than the running
//      around them (more than 15% faster than the rolling median), paired with the recoveries between them
//   5. otherwise 1 km (or mile) splits
// Strides are their own group (update 4, task 2c): short fast efforts (40 s and 200 m at most) with a jog or walk of
// at least 30 s after each, in a block of 2 to 10 before the main set, after it, or on their own after an easy run.
// They are found before the interval set, never join it, and are left out of its averages, count and fastest rep.
// The runner can mark any part as warm-up, stride, interval, recovery or cool-down; that is kept with the run.
// Reps are never judged against the easy-pace band; strides just get a consistency note.
// Update 6 (2 Dec), D6, after three runs that were read wrongly:
//   - a rep is not cut in two by a brief slow-down (a turn, traffic, a GPS wobble): the two parts are joined and the
//     slow-down is noted on the rep
//   - an interval rep is at least 45 s; shorter efforts are strides, a set of their own, or nothing
//   - a long stretch clearly faster than easy pace is a steady or tempo block, never a "cool-down"; a cool-down is
//     slower than the work and comes after it
//   - reps of the same length are one set ("20 × 23 s"); strides are a small group before or after a different set
//   - with laps, a rep lap is clearly faster (15%) than the recovery laps; standing laps are never reps, recovery
//     laps next to each other are one row, and one below walking speed shows "standing"
//   - "Even reps" is only said when the paces are within 3%
import type { Activity, Lap, StreamPoint } from '../lib/types';

export type SegmentKind = 'warmup' | 'run' | 'recovery' | 'cooldown' | 'split' | 'stride' | 'steady';
export interface Segment {
  kind: SegmentKind;
  /** Rep or split number (1-based) for runs and splits */
  n?: number;
  startS: number;
  endS: number;
  timeS: number;
  distanceM: number;
  paceS?: number;
  avgHr?: number;
  maxHr?: number;
  cadence?: number;
  elevChangeM?: number;
  /** A recovery that belongs to the strides (the jog back after a stride), not to the interval set */
  of?: 'strides';
  /** Marked by the runner */
  byHand?: boolean;
  /** Brief slow-downs kept inside a rep (update 6): how many, and their seconds in all */
  pauses?: { n: number; s: number };
  /** "one 8 s slow-down kept inside" */
  note?: string;
  /** A recovery below walking speed: shown as "standing", with no pace */
  standing?: boolean;
  /** A steady block at the runner's tempo pace or faster */
  tempo?: boolean;
}
/** The runner's own paces (s/km), to tell steady running from easy running. Without them only the run itself is used. */
export interface SplitPaces { /** The fast end of easy pace */ easyFastS?: number; /** The slow end of threshold pace */ tempoS?: number }
export type SplitMethod = 'workout' | 'laps' | 'entered' | 'auto' | 'splits' | 'none';
export interface Intervals {
  method: SplitMethod;
  /** "6 × 30 s strides", "5 × 1 km", "Splits" */
  title: string;
  /** "found automatically", "from your workout", "from your laps", "as you entered them" */
  caption: string;
  segments: Segment[];
  reps: Segment[];
  /** The strides group, when there is one: "Strides ×4 · avg 20 s · 98 m · jog-back recovery" */
  strides?: { reps: Segment[]; avgTimeS: number; avgDistM?: number; recovery: 'jog-back' | 'walk'; line: string };
  /** A long steady or tempo block, when the run has no interval set (update 6) */
  steady?: Segment;
  summary?: { avgRepPaceS?: number; avgRepTimeS: number; avgRepDistM?: number; avgRecoveryS?: number; spreadS?: number; faded: boolean; note: string; ok: boolean };
  footnote: string;
}

const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Stats for the stream between two times */
function stats(s: StreamPoint[], startS: number, endS: number): Pick<Segment, 'avgHr' | 'maxHr' | 'cadence' | 'elevChangeM' | 'distanceM'> {
  const pts = s.filter((p) => p.t >= startS && p.t <= endS);
  if (!pts.length) return { distanceM: 0 };
  const hr = pts.map((p) => p.hr).filter((x): x is number => !!x);
  const cad = pts.map((p) => p.cad).filter((x): x is number => !!x);
  const alt = pts.filter((p) => p.alt != null);
  return {
    distanceM: pts[pts.length - 1].d - pts[0].d,
    avgHr: hr.length ? Math.round(mean(hr)) : undefined,
    maxHr: hr.length ? Math.max(...hr) : undefined,
    cadence: cad.length ? Math.round(mean(cad)) : undefined,
    elevChangeM: alt.length > 1 ? Math.round(alt[alt.length - 1].alt! - alt[0].alt!) : undefined,
  };
}
function seg(kind: SegmentKind, startS: number, endS: number, s: StreamPoint[] | undefined, extra: Partial<Segment> = {}): Segment {
  const st = s?.length ? stats(s, startS, endS) : { distanceM: 0 };
  const distanceM = extra.distanceM ?? st.distanceM;
  const timeS = extra.timeS ?? endS - startS;
  return { kind, startS, endS, timeS, ...st, ...extra, distanceM, paceS: distanceM > 20 ? timeS / (distanceM / 1000) : undefined };
}

/** Round a rep length to a friendly figure: "30 s", "1:30", "400 m", "1 km" */
function repName(reps: Segment[], strides: boolean): string {
  const n = reps.length;
  const t = median(reps.map((r) => r.timeS)), d = median(reps.map((r) => r.distanceM));
  // "30 s" for 29 to 31 s, but 23 s stays 23 s
  const r5 = Math.round(t / 5) * 5, secs = Math.abs(t - r5) <= 1.5 ? r5 : Math.round(t);
  if (strides || t < 75) return `${n} × ${secs} s${strides ? ' strides' : ''}`;
  const km = d / 1000;
  for (const nice of [0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 1.6, 2, 3, 4, 5]) if (Math.abs(km - nice) / nice < 0.06) return `${n} × ${nice < 1 ? `${Math.round(nice * 1000)} m` : `${nice} km`}`;
  const m = Math.round(t / 15) * 15;
  return `${n} × ${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Reps of the same length are one set (within 20% of the set's usual time), in the order the sets first appear */
export function repSets(reps: Segment[]): Segment[][] {
  const sets: Segment[][] = [];
  for (const r of reps) {
    const home = sets.find((g) => { const m = median(g.map((x) => x.timeS)); return Math.abs(r.timeS - m) <= m * 0.2; });
    if (home) home.push(r); else sets.push([r]);
  }
  return sets;
}
/** "2 × 2 km", or "4 × 1 km + 4 × 400 m" for a session of more than one set */
function setsName(reps: Segment[]): string {
  const sets = repSets(reps);
  return sets.length <= 1 || sets.length > 3 ? repName(reps, false) : sets.map((g) => repName(g, false)).join(' + ');
}

/** A rep is not cut in two by a brief slow-down: parts with a short break between them are one rep, and the
 *  slow-down is noted. Short means under 30 s and under a tenth of the longer part (never less than 10 s), so the
 *  20 s standing rest of 8 × 400 m stays a rest. */
function joinShortBreaks(reps: Segment[], s: StreamPoint[]): Segment[] {
  const out: Segment[] = [];
  for (const r of reps) {
    const prev = out[out.length - 1];
    const gap = prev ? r.startS - prev.endS : Infinity;
    if (prev && gap < Math.min(30, Math.max(10, Math.max(prev.timeS, r.timeS) * 0.1))) {
      out[out.length - 1] = seg('run', prev.startS, r.endS, s, { pauses: { n: (prev.pauses?.n ?? 0) + 1, s: (prev.pauses?.s ?? 0) + gap } });
    } else out.push(r);
  }
  return out;
}

function withPairs(reps: Segment[], s: StreamPoint[] | undefined, total: { endS: number }): Segment[] {
  const out: Segment[] = [];
  if (reps[0].startS > 5) out.push(seg('warmup', 0, reps[0].startS, s));
  reps.forEach((r, i) => {
    out.push({ ...r, kind: 'run', n: i + 1 });
    const next = reps[i + 1];
    if (next && next.startS - r.endS > 2) out.push(seg('recovery', r.endS, next.startS, s));
  });
  const last = reps[reps.length - 1];
  if (total.endS - last.endS > 5) out.push(seg('cooldown', last.endS, total.endS, s));
  return out;
}

function summarise(reps: Segment[], segments: Segment[], strides: boolean): Intervals['summary'] {
  const paces = reps.map((r) => r.paceS).filter((x): x is number => !!x);
  const rec = segments.filter((x) => x.kind === 'recovery');
  const spread = paces.length > 1 ? Math.max(...paces) - Math.min(...paces) : undefined;
  const firstHalf = mean(paces.slice(0, Math.ceil(paces.length / 2))), lastHalf = mean(paces.slice(Math.floor(paces.length / 2)));
  const faded = paces.length >= 3 && lastHalf > firstHalf * 1.05;
  const word = strides ? 'Stride' : 'Rep';
  const fastest = reps.filter((r) => r.paceS).sort((x, y) => x.paceS! - y.paceS!)[0];
  // "Even" only when it is true: within 3% (update 6). Otherwise say which rep stood out.
  const even = spread != null && spread / mean(paces) < 0.03;
  const note = !paces.length ? `${reps.length} reps` : faded
    ? `The reps faded: the last ones were ${Math.round(((lastHalf - firstHalf) / firstHalf) * 100)}% slower than the first. Start the first rep a touch easier next time.`
    : spread == null ? ''
    : even ? `Even reps: only ${Math.round(spread)} s/km between fastest and slowest${strides ? ', which is what strides are for' : ''}.`
    : paces.length === 2 && paces[1] < paces[0] ? `Second rep ${Math.round(spread)} s/km faster: a good progression.`
    : `${word} ${fastest?.n ?? 1} was the fastest, ${Math.round(spread)} s/km quicker than the slowest.`;
  return {
    avgRepPaceS: paces.length ? mean(paces) : undefined, avgRepTimeS: mean(reps.map((r) => r.timeS)), avgRepDistM: reps.some((r) => r.distanceM) ? mean(reps.map((r) => r.distanceM)) : undefined,
    avgRecoveryS: rec.length ? mean(rec.map((r) => r.timeS)) : undefined, spreadS: spread, faded, note, ok: !faded,
  };
}

/** Consecutive warm-up laps (or cool-down or recovery laps) become one row, as on the watch: "Warm up · 31:17 · 6.48 km" */
function mergeEnds(segments: Segment[], s?: StreamPoint[]): Segment[] {
  const out: Segment[] = [];
  for (const x of segments) {
    const prev = out[out.length - 1];
    if (prev && prev.kind === x.kind && (x.kind === 'warmup' || x.kind === 'cooldown' || x.kind === 'recovery' && prev.of === x.of && !prev.byHand && !x.byHand)) {
      const distanceM = prev.distanceM + x.distanceM, timeS = prev.timeS + x.timeS;
      const st: Partial<Segment> = s?.length ? stats(s, prev.startS, x.endS) : {};
      out[out.length - 1] = { ...prev, ...st, endS: x.endS, timeS, distanceM, paceS: distanceM > 20 ? timeS / (distanceM / 1000) : undefined, avgHr: st.avgHr ?? (prev.avgHr && x.avgHr ? Math.round((prev.avgHr * prev.timeS + x.avgHr * x.timeS) / timeS) : prev.avgHr ?? x.avgHr) };
    } else out.push(x);
  }
  return out;
}

/** Speed (m/s) at each point over a window of about `win` seconds */
function speeds(s: StreamPoint[], win = 10): number[] {
  const out: number[] = [];
  let j = 0, k = 0;
  for (let i = 0; i < s.length; i++) {
    while (s[i].t - s[j].t > win / 2) j++;
    while (k < s.length - 1 && s[k + 1].t - s[i].t <= win / 2) k++;
    const dt = s[k].t - s[j].t;
    out.push(dt > 0 ? (s[k].d - s[j].d) / dt : 0);
  }
  return out;
}

/** Rule 4: reps found in the pace stream */
export function detectReps(s: StreamPoint[]): Segment[] {
  if (s.length < 30) return [];
  const v = speeds(s, 10);
  // Rolling median of the running around each point (±3 minutes), from a thinned copy so it stays fast
  const step = Math.max(1, Math.floor(s.length / 600));
  const thin = s.map((p, i) => ({ t: p.t, v: v[i] })).filter((_, i) => i % step === 0);
  // The whole run's median too (update 4): inside a set of long reps the running around a rep is mostly other reps,
  // so the local median alone hides them (5 × 1 km after strides was not found)
  const whole = median(thin.filter((x) => x.v > 1).map((x) => x.v));
  const thr: number[] = s.map((p) => Math.min(median(thin.filter((x) => Math.abs(x.t - p.t) <= 180 && x.v > 1).map((x) => x.v)), whole || Infinity) * 1.15);
  const fast: boolean[] = s.map((_, i) => thr[i] > 0 && v[i] > thr[i] && v[i] > 2.5);
  // Edges from a short (3 s) window, so a 30 s stride is not smeared into 35 s by the smoothing
  const v3 = speeds(s, 3);
  // Contiguous fast stretches, small gaps (under 4 s) bridged
  const runs: { a: number; b: number }[] = [];
  let start = -1, lastFast = -1;
  for (let i = 0; i < s.length; i++) {
    if (fast[i]) { if (start < 0) start = i; lastFast = i; }
    else if (start >= 0 && s[i].t - s[lastFast].t > 4) { runs.push({ a: start, b: lastFast }); start = -1; }
  }
  if (start >= 0) runs.push({ a: start, b: lastFast });
  const tight = runs.map((r) => {
    let a = r.a, b = r.b;
    while (a < b && v3[a] <= thr[a]) a++;
    while (b > a && v3[b] <= thr[b]) b--;
    while (a > 0 && v3[a - 1] > thr[a - 1] && s[r.a].t - s[a - 1].t < 6) a--;
    while (b < s.length - 1 && v3[b + 1] > thr[b + 1] && s[b + 1].t - s[r.b].t < 6) b++;
    return { a, b };
  });
  const raw = tight.filter((r) => s[r.b].t - s[r.a].t >= 15).map((r) => seg('run', s[r.a].t, s[r.b].t, s));
  if (raw.length < 2) return [];
  const reps = joinShortBreaks(raw, s);
  // Two parts that were really one rep leave a single block: it stands when it is a real effort (3 minutes or more)
  return reps.length >= 2 || reps[0].timeS >= 180 ? reps : [];
}

const lapSeg = (l: Lap, kind: SegmentKind, s?: StreamPoint[]): Segment => seg(kind, l.startS, l.startS + l.durationS, s, { distanceM: l.distanceM, timeS: l.durationS, ...(l.avgHr ? { avgHr: l.avgHr } : {}) });

/** Even laps (all about 1 km or 1 mile) are the watch's auto-laps, not reps */
const autoLaps = (laps: Lap[]) => {
  const inner = laps.slice(0, -1);
  return inner.length >= 2 && inner.every((l) => Math.abs(l.distanceM - 1000) < 25) || inner.length >= 2 && inner.every((l) => Math.abs(l.distanceM - 1609.344) < 30);
};

/** Rule 5: per-km (or per-mile) splits from the stream */
function splits(a: Activity, unitM: number): Segment[] {
  const s = a.streams;
  if (!s?.length) return [];
  const out: Segment[] = [];
  let from = s[0];
  for (const p of s) {
    if (p.d - from.d >= unitM) { out.push(seg('split', from.t, p.t, s, { n: out.length + 1 })); from = p; }
  }
  const last = s[s.length - 1];
  if (last.d - from.d > 50) out.push(seg('split', from.t, last.t, s, { n: out.length + 1 }));
  return out;
}

/** What counts as a stride: tuned per runner by their corrections */
export interface StrideRule { maxS: number; maxM: number }
export const STRIDE_RULE: StrideRule = { maxS: 40, maxM: 200 };
const MIN_STRIDE_RECOVERY_S = 30;
/** A watch lap short enough to be a stride: left out of a session's work pace, rep count and work volume */
export const isStrideLap = (l: { durationS: number; distanceM: number }, rule: StrideRule = STRIDE_RULE) => l.durationS <= rule.maxS && l.distanceM <= rule.maxM;

/**
 * Finds the strides among the fast parts and relabels them, before the interval set is read from what is left.
 * A block of 2 to 10 strides at the start, at the end, or making up all the fast parts.
 */
export function markStrides(segments: Segment[], rule: StrideRule = STRIDE_RULE): Segment[] {
  const out = segments.map((x) => ({ ...x }));
  const runs = out.map((x, i) => (x.kind === 'run' ? i : -1)).filter((i) => i >= 0);
  if (runs.length < 2) return out;
  const isStride = (i: number) => {
    const x = out[i];
    if (x.byHand || x.timeS > rule.maxS || (x.distanceM > 0 && x.distanceM > rule.maxM)) return false;
    // The jog or walk after it, up to the next fast part
    let rec = 0, j = i + 1;
    for (; j < out.length && out[j].kind !== 'run'; j++) if (out[j].kind === 'recovery') rec += out[j].timeS;
    return j >= out.length || rec >= MIN_STRIDE_RECOVERY_S;
  };
  const cand = runs.map(isStride);
  // Parts the runner marked by hand at either end are theirs: the blocks are looked for inside them
  let from = 0; while (from < runs.length && out[runs[from]].byHand) from++;
  let to = runs.length; while (to > from && out[runs[to - 1]].byHand) to--;
  let lead = 0; while (from + lead < to && cand[from + lead]) lead++;
  let trail = 0; while (trail < to - from - lead && cand[to - 1 - trail]) trail++;
  const block = (at: number, n: number) => (n >= 2 && n <= 10 ? runs.slice(at, at + n) : []);
  const all = lead === to - from;
  const picks = all ? block(from, lead) : [...block(from, lead), ...block(to - trail, trail)];
  if (!picks.length) return out;
  const set = new Set(picks);
  for (const i of picks) {
    out[i].kind = 'stride';
    // The recovery after a stride is the jog back, not part of the interval set
    for (let j = i + 1; j < out.length && out[j].kind !== 'run' && out[j].kind !== 'stride' && !set.has(j); j++) if (out[j].kind === 'recovery') out[j].of = 'strides';
  }
  return out;
}

/** Parts the runner marked by hand (kept with the run), by the second each part starts at */
export type SegmentOverrides = Record<string, 'warmup' | 'stride' | 'run' | 'recovery' | 'cooldown'>;
export const segKey = (x: Pick<Segment, 'startS'>) => String(Math.round(x.startS));

/** Strides, the runner's own marks, numbering and the summaries, for a run already split into parts */
/** Short efforts that are neither strides nor part of the main set are not reps (an interval rep is 45 s or more):
 *  they go back into the running around them. */
const MIN_REP_S = 45;
function dropStrayShort(segments: Segment[]): Segment[] {
  const runs = segments.filter((x) => x.kind === 'run');
  if (runs.length < 2) return segments;
  const sets = repSets(runs);
  const main = sets.reduce((best, g) => (g.reduce((t, x) => t + x.timeS, 0) > best.reduce((t, x) => t + x.timeS, 0) ? g : best), sets[0]);
  const stray = new Set(runs.filter((x) => x.timeS < MIN_REP_S && !x.byHand && !main.includes(x)));
  if (!stray.size) return segments;
  const out = segments.map((x) => (stray.has(x) ? { ...x, kind: 'recovery' as SegmentKind, n: undefined } : x));
  return regroup(out);
}
/** After parts changed kind: what lies before the first effort is warm-up, after the last cool-down, between them recovery */
function regroup(segments: Segment[], s?: StreamPoint[]): Segment[] {
  const work = (x: Segment) => x.kind === 'run' || x.kind === 'stride' || x.kind === 'steady';
  const first = segments.findIndex(work), last = segments.length - 1 - [...segments].reverse().findIndex(work);
  if (first < 0) return segments;
  return mergeEnds(segments.map((x, i) => (work(x) || x.byHand || x.kind === 'split' ? x : { ...x, kind: (i < first ? 'warmup' : i > last ? 'cooldown' : 'recovery') as SegmentKind })), s);
}
/** A long stretch clearly faster than easy pace is steady (or tempo) running, not a warm-up or cool-down; and what
 *  follows the last rep is a cool-down only if it is slower than the reps. */
function markSteady(segments: Segment[], o: SplitPaces, s?: StreamPoint[]): Segment[] {
  const repPace = median(segments.filter((x) => x.kind === 'run' && x.paceS).map((x) => x.paceS!));
  const steady = (x: Segment): Segment => ({ ...x, kind: 'steady', tempo: !!o.tempoS && !!x.paceS && x.paceS <= o.tempoS * 1.03 });
  const out: Segment[] = [];
  for (const x of segments) {
    if (x.byHand || !x.paceS || (x.kind !== 'warmup' && x.kind !== 'cooldown')) { out.push(x); continue; }
    if (x.kind === 'cooldown' && repPace > 0 && x.timeS >= 120 && x.paceS <= repPace * 1.03) { out.push(steady(x)); continue; }
    if (!o.easyFastS || x.timeS <= 600) { out.push(x); continue; }
    const limit = 1000 / (o.easyFastS * 0.97);
    // With the track: the longest stretch faster than easy pace inside this part (dips under 30 s bridged), so the
    // jog before it and the cool-down after it stay what they are
    const pts = s?.filter((p) => p.t >= x.startS && p.t <= x.endS) ?? [];
    if (pts.length > 30) {
      const v = speeds(pts, 30);
      let best: [number, number] | undefined, from = -1, lastFast = -1;
      const close = () => { if (from >= 0 && (!best || pts[lastFast].t - pts[from].t > pts[best[1]].t - pts[best[0]].t)) best = [from, lastFast]; from = -1; };
      for (let i = 0; i < pts.length; i++) {
        if (v[i] > limit) { if (from < 0) from = i; lastFast = i; }
        else if (from >= 0 && pts[i].t - pts[lastFast].t > 30) close();
      }
      close();
      const found = best as [number, number] | undefined;
      if (!found || pts[found[1]].t - pts[found[0]].t <= 600) { out.push(x); continue; }
      // Short ends are not worth a row of their own
      const a = pts[found[0]].t - x.startS < 20 ? x.startS : pts[found[0]].t, b = x.endS - pts[found[1]].t < 20 ? x.endS : pts[found[1]].t;
      if (a > x.startS) out.push(seg(x.kind, x.startS, a, s));
      out.push(steady(seg('steady', a, b, s)));
      if (b < x.endS) out.push(seg(x.kind, b, x.endS, s));
    } else out.push(x.paceS < o.easyFastS * 0.97 ? steady(x) : x);
  }
  return out;
}

function finish(method: SplitMethod, caption: string, footnote: string, raw: Segment[], a: Activity, rule: StrideRule, paces: SplitPaces = {}): Intervals {
  const marks: SegmentOverrides = a.segmentKinds ?? {};
  // The runner's marks first (they are final), then strides among what is left
  let segments = raw.map((x) => (marks[segKey(x)] ? { ...x, kind: marks[segKey(x)] as SegmentKind, byHand: true } : x));
  segments = markStrides(segments, rule);
  segments = regroup(markSteady(dropStrayShort(segments), paces, a.streams?.length ? a.streams : undefined), a.streams?.length ? a.streams : undefined);
  // Recoveries: one row each, and "standing" below walking speed (1 m/s)
  segments = segments.map((x) => {
    const y = x.kind === 'recovery' && x.timeS > 0 && x.distanceM / x.timeS < 1 ? { ...x, standing: true, paceS: undefined } : x;
    return y.pauses ? { ...y, note: `${y.pauses.n === 1 ? 'one' : y.pauses.n} ${Math.round(y.pauses.s)} s slow-down${y.pauses.n === 1 ? '' : 's'} kept inside` } : y;
  });
  let n = 0, k = 0;
  segments = segments.map((x) => (x.kind === 'run' ? { ...x, n: ++n } : x.kind === 'stride' ? { ...x, n: ++k } : { ...x, n: undefined }));
  const reps = segments.filter((x) => x.kind === 'run');
  const str = segments.filter((x) => x.kind === 'stride');
  const main = segments.filter((x) => !(x.kind === 'recovery' && x.of === 'strides'));
  const strides = str.length ? (() => {
    const avgTimeS = mean(str.map((r) => r.timeS)), withD = str.filter((r) => r.distanceM > 0);
    const avgDistM = withD.length ? mean(withD.map((r) => r.distanceM)) : undefined;
    const jogs = segments.filter((x) => x.kind === 'recovery' && x.of === 'strides' && x.paceS);
    const recovery: 'jog-back' | 'walk' = jogs.length && median(jogs.map((x) => x.paceS!)) > 600 ? 'walk' : 'jog-back';
    return { reps: str, avgTimeS, avgDistM, recovery, line: `Strides ×${str.length} · avg ${Math.round(avgTimeS)} s${avgDistM ? ` · ${Math.round(avgDistM)} m` : ''} · ${recovery === 'walk' ? 'walk' : 'jog-back'} recovery` };
  })() : undefined;
  const steady = reps.length ? undefined : segments.filter((x) => x.kind === 'steady').sort((x, y) => y.timeS - x.timeS)[0];
  const km = (m: number) => `${(Math.round(m / 100) / 10).toFixed(1).replace(/\.0$/, '')} km`;
  const title = reps.length ? setsName(reps) : steady ? `${steady.tempo ? 'Tempo' : 'Steady'} ${km(steady.distanceM)}` : str.length ? `${str.length} × ${Math.round(median(str.map((r) => r.timeS)) / 5) * 5} s strides` : 'Splits';
  return {
    method, caption, footnote: `${footnote}${strides ? ' Strides are short (under 40 s and 200 m) fast efforts with a jog or walk after each: they have their own group and are left out of the interval averages.' : ''}`,
    title, segments, reps, strides, steady,
    // The interval averages, count and fastest rep leave the strides and their jogs out
    summary: reps.length ? summarise(reps, main, false) : steady ? undefined : str.length ? summarise(str, segments, true) : undefined,
  };
}

export function splitRun(a: Activity, units: 'km' | 'mi' = 'km', rule: StrideRule = STRIDE_RULE, paces: SplitPaces = {}): Intervals {
  const s = a.streams?.length ? a.streams : undefined;
  const endS = s ? s[s.length - 1].t : a.durationS;
  const laps = a.laps ?? [];

  // 1. Workout steps from the watch
  if (laps.length > 1 && laps.some((l) => l.intensity === 'active') && laps.some((l) => l.intensity && l.intensity !== 'active')) {
    const kindOf = (l: Lap, i: number): SegmentKind => l.intensity === 'warmup' ? 'warmup' : l.intensity === 'cooldown' ? 'cooldown' : l.intensity === 'rest' || l.intensity === 'recovery' ? 'recovery' : i === 0 && laps.length > 2 && !laps.some((x) => x.intensity === 'warmup') ? 'warmup' : 'run';
    let n = 0;
    const segments = mergeEnds(laps.map((l, i) => { const k = kindOf(l, i); return { ...lapSeg(l, k, s), ...(k === 'run' ? { n: ++n } : {}) }; }), s);
    if (segments.filter((x) => x.kind === 'run').length >= 2) return finish('workout', 'from your workout', 'Split using the workout steps your watch recorded (warm up, run, recovery, cool down).', segments, a, rule, paces);
  }
  // 2. Manual laps
  if (laps.length >= 3 && !autoLaps(laps)) {
    // Speeds, not paces: a standing lap has no pace. Standing laps (under 1 m/s) are never reps and are left out
    // of the comparison; the moving laps are split into a faster and a slower group, and a rep lap is one of the
    // faster group that is over 15% faster than the usual recovery lap (update 6: with the old "faster than the
    // median lap", the jogs between sprints counted as reps whenever half the laps were spent standing).
    const v = laps.map((l) => (l.durationS > 0 ? l.distanceM / l.durationS : 0));
    const moving = v.filter((x) => x >= 1).sort((x, y) => x - y);
    let cut = Infinity, slowMed = 0;
    if (moving.length >= 3) {
      let best = Infinity;
      for (let i = 1; i < moving.length; i++) {
        const lo = moving.slice(0, i), hi = moving.slice(i), ml = mean(lo), mh = mean(hi);
        const sse = lo.reduce((t, x) => t + (x - ml) ** 2, 0) + hi.reduce((t, x) => t + (x - mh) ** 2, 0);
        if (sse < best) { best = sse; cut = moving[i]; slowMed = median(lo); }
      }
    }
    const isRep = v.map((x) => x >= cut && x > slowMed * 1.15);
    if (isRep.filter(Boolean).length >= 2) {
      let n = 0;
      const firstRep = isRep.indexOf(true), lastRep = isRep.lastIndexOf(true);
      const segments = mergeEnds(laps.map((l, i) => {
        const k: SegmentKind = isRep[i] ? 'run' : i < firstRep ? 'warmup' : i > lastRep ? 'cooldown' : 'recovery';
        return { ...lapSeg(l, k, s), ...(k === 'run' ? { n: ++n } : {}) };
      }), s);
      return finish('laps', 'from your laps', 'Split using the laps you pressed on your watch: the faster laps are the reps.', segments, a, rule, paces);
    }
  }
  // 3. Reps entered by hand
  if (a.reps?.some((r) => r.kind === 'work' && r.timeS)) {
    let t = 0, n = 0;
    const segments: Segment[] = a.reps.map((r) => {
      const kind: SegmentKind = r.kind === 'work' ? 'run' : r.kind === 'warmup' ? 'warmup' : r.kind === 'cooldown' ? 'cooldown' : 'recovery';
      const timeS = r.timeS ?? 0;
      const x: Segment = { kind, startS: t, endS: t + timeS, timeS, distanceM: r.distanceM ?? 0, paceS: r.distanceM && timeS ? timeS / (r.distanceM / 1000) : undefined, avgHr: r.avgHr, ...(kind === 'run' ? { n: ++n } : {}) };
      t += timeS;
      return x;
    });
    const reps = segments.filter((x) => x.kind === 'run');
    const strides = median(reps.map((r) => r.timeS)) < 60;
    return { method: 'entered', title: repName(reps, strides), caption: 'as you entered them', segments, reps, summary: summarise(reps, segments, strides), footnote: 'These are the reps you entered. Once the watch file arrives (from Strava or an upload), Ritmo splits the run from it.' };
  }
  // 4. Found automatically in the pace stream
  if (s) {
    const found = detectReps(s);
    if (found.length >= 1) {
      return finish('auto', 'found automatically', 'Found automatically: stretches clearly faster (over 15%) than the running around them. A brief slow-down inside a rep is kept inside it. Before the first rep is the warm up; after the last, the cool down if it is slower than the reps.', withPairs(found, s, { endS }), a, rule, paces);
    }
  }
  // 5. Splits
  const unitM = units === 'mi' ? 1609.344 : 1000;
  const sp = splits(a, unitM);
  if (sp.length) return { method: 'splits', title: 'Splits', caption: `per ${units}`, segments: sp, reps: [], footnote: `No reps or laps in this run, so it is shown in ${units === 'mi' ? 'mile' : '1 km'} splits.` };
  return { method: 'none', title: 'Splits', caption: '', segments: [], reps: [], footnote: 'This run has no laps, reps or GPS track to split.' };
}

/** "0:31.6" under a minute (tenths), "31:17" or "1:09:49" otherwise */
export function segTime(s: number): string {
  if (s < 60) return `0:${(Math.round(s * 10) / 10).toFixed(1).padStart(4, '0')}`;
  const r = Math.round(s), h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60), sec = r % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
