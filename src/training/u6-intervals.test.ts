// Update 6 (2 Dec), D6: three of Ryan's runs that were split wrongly, rebuilt from their figures (pace only: the
// real GPS tracks are personal and stay out of the repository), plus the rules they led to.
import { describe, expect, it } from 'vitest';
import type { Activity, Lap, StreamPoint } from '../lib/types';
import { splitRun, STRIDE_RULE } from './intervals';
import { looksLikeHyrox } from '../hyrox/predict';

/** A 1 Hz stream from pieces of [seconds, pace s/km] */
function stream(pieces: [number, number][]): StreamPoint[] {
  const out: StreamPoint[] = [{ t: 0, d: 0 }];
  let t = 0, d = 0;
  for (const [secs, pace] of pieces) for (let i = 0; i < secs; i++) { t++; d += 1000 / pace; out.push({ t, d }); }
  return out;
}
const run = (s: StreamPoint[] | undefined, extra: Partial<Activity> = {}): Activity => ({ id: 'r', source: 'strava', sourceIds: {}, startTime: '2026-12-02T05:50:00Z', name: 'Morning Run', sport: 'run', distanceM: s ? s[s.length - 1].d : 0, durationS: s ? s[s.length - 1].t : 0, movingS: s ? s[s.length - 1].t : 0, streams: s, detailScore: 5, importedAt: '', ...extra });
/** Ryan's paces, about: easy from 4:15/km, threshold to 3:35/km */
const PACES = { easyFastS: 255, tempoS: 215 };
const split = (a: Activity) => splitRun(a, 'km', STRIDE_RULE, PACES);
const kinds = (a: Activity) => split(a).segments.map((x) => x.kind);

describe('2 Dec: 2 km at 4:00, 1 km jog, 2 km at 3:46 inside a 15.3 km run', () => {
  // Warm-up 4.98 km at 5:09; the first rep has an 8 s slow-down to 4:43 after 35 s; cool-down 5.32 km at 5:04
  const s = stream([[1542, 309], [35, 240], [8, 283], [436, 240], [297, 294], [455, 226], [1619, 304]]);
  const autoLaps: Lap[] = Array.from({ length: 16 }, (_, i) => ({ index: i, startS: i * 300, durationS: 300, distanceM: i < 15 ? 1000 : 310 }));
  const iv = split(run(s, { laps: autoLaps }));
  it('is 2 × 2 km, not "3 × 7:15"', () => {
    expect(iv.method).toBe('auto');
    expect(iv.reps).toHaveLength(2);
    expect(iv.title).toBe('2 × 2 km');
    expect(kinds(run(s))).toEqual(['warmup', 'run', 'recovery', 'run', 'cooldown']);
  });
  it('keeps the 8 s slow-down inside the first rep, and says so', () => {
    const [a, b] = iv.reps;
    expect(a.distanceM / 1000).toBeGreaterThan(1.9); expect(a.distanceM / 1000).toBeLessThan(2.1);
    expect(a.pauses?.n).toBe(1);
    expect(a.note).toMatch(/^one \d+ s slow-down kept inside$/);
    expect(b.pauses).toBeUndefined();
    expect(b.distanceM / 1000).toBeGreaterThan(1.9); expect(b.distanceM / 1000).toBeLessThan(2.1);
  });
  it('the header figures come from the two real reps', () => {
    expect(iv.summary!.avgRepTimeS).toBeGreaterThan(445); expect(iv.summary!.avgRepTimeS).toBeLessThan(490);
    expect(iv.summary!.avgRepPaceS!).toBeGreaterThan(228); expect(iv.summary!.avgRepPaceS!).toBeLessThan(238);
    expect(iv.summary!.avgRecoveryS!).toBeGreaterThan(285); expect(iv.summary!.avgRecoveryS!).toBeLessThan(310);
    expect(iv.summary!.note).toMatch(/^Second rep 1[0-9] s\/km faster: a good progression\.$/);
  });
  it('the 5 km after the reps is a cool-down: it is slower than them', () => expect(iv.segments[iv.segments.length - 1].kind).toBe('cooldown'));
  it('16 one-kilometre auto-laps are not a HYROX session', () => expect(looksLikeHyrox(autoLaps)).toBe(false));
});

describe('28 Nov: 5.02 km at 3:47, fast from start to finish', () => {
  // Two 20 s strides in the first 400 m, then 4.63 km at 3:44
  const iv = split(run(stream([[20, 190], [40, 262], [20, 190], [32, 258], [1037, 224]])));
  it('the 4.6 km at 3:44 is a steady block, never a cool-down', () => {
    expect(iv.segments.some((x) => x.kind === 'cooldown')).toBe(false);
    expect(iv.steady).toBeDefined();
    expect(iv.steady!.distanceM / 1000).toBeGreaterThan(4.5);
    expect(iv.steady!.paceS!).toBeGreaterThan(220); expect(iv.steady!.paceS!).toBeLessThan(228);
    expect(iv.title).toMatch(/^Steady 4\.[67] km$/);
  });
  it('the two short efforts before it are strides, not an interval set', () => { expect(iv.reps).toHaveLength(0); expect(iv.strides?.reps).toHaveLength(2); });
  it('at threshold pace it is called tempo', () => {
    const t = split(run(stream([[600, 300], [20, 185], [60, 310], [20, 185], [60, 310], [1200, 213], [300, 310]])));
    expect(t.title).toMatch(/^Tempo 5\.6 km$/);
    expect(t.segments[t.segments.length - 1].kind).toBe('cooldown');
  });
  it('without the runner\'s paces, running as fast as the reps after them is still not a cool-down', () => {
    const p = splitRun(run(stream([[900, 310], [240, 215], [120, 320], [240, 215], [120, 320], [600, 216]])));
    expect(p.segments[p.segments.length - 1].kind).not.toBe('cooldown');
  });
});

describe('21 Nov: about 20 identical 23 s reps, lap pressed at every change', () => {
  // Each rep: 23 s fast, a 40 s jog at 4:58, then standing. After rep 10 only standing.
  const laps: Lap[] = [];
  let t = 0;
  const lap = (durationS: number, distanceM: number) => { laps.push({ index: laps.length, startS: t, durationS, distanceM }); t += durationS; };
  lap(720, 2320);
  for (let i = 0; i < 20; i++) {
    lap(23, 23 * (5.4 + (i % 5) * 0.12));
    if (i === 19) break;
    if (i === 9) { lap(70, 6); continue; }
    lap(40, 134); lap(35, 3);
  }
  lap(540, 1650);
  const iv = split(run(undefined, { laps, durationS: t, movingS: t, distanceM: laps.reduce((a, l) => a + l.distanceM, 0) }));
  it('is one set of 20, not strides, intervals and more strides', () => {
    expect(iv.method).toBe('laps');
    expect(iv.reps).toHaveLength(20);
    expect(iv.strides).toBeUndefined();
    expect(iv.title).toBe('20 × 23 s');
    expect(iv.reps.every((r) => r.timeS === 23)).toBe(true);
  });
  it('the 40 s jogs are recoveries, never reps', () => expect(iv.segments.filter((x) => x.kind === 'run' && x.timeS > 30)).toHaveLength(0));
  it('each rep has one recovery row: the jog and the standing are joined', () => {
    const rec = iv.segments.filter((x) => x.kind === 'recovery');
    expect(rec).toHaveLength(19);
    expect(rec[0].timeS).toBe(75);
    for (let i = 1; i < iv.segments.length; i++) expect(iv.segments[i].kind === 'recovery' && iv.segments[i - 1].kind === 'recovery').toBe(false);
  });
  it('a recovery spent standing says "standing", with no pace like 45:01/km', () => {
    const still = iv.segments.filter((x) => x.standing);
    expect(still).toHaveLength(1);
    expect(still[0].paceS).toBeUndefined();
    expect(iv.segments.filter((x) => x.kind === 'recovery' && !x.standing).every((x) => x.paceS! < 900)).toBe(true);
  });
  it('does not call the reps even when they are 8% apart', () => {
    expect(iv.summary!.note).not.toMatch(/^Even reps/);
    expect(iv.summary!.note).toMatch(/^Rep \d+ was the fastest, \d+ s\/km quicker than the slowest\.$/);
    expect(Math.round(iv.summary!.avgRepTimeS)).toBe(23);
  });
  it('62 laps in a rep, jog, stand pattern are not offered as a HYROX session', () => expect(looksLikeHyrox(laps)).toBe(false));
});

describe('the rules', () => {
  it('a short standing rest is still a rest: 8 × 400 m with 20 s is 8 reps', () => {
    const pieces: [number, number][] = [[600, 300]];
    for (let i = 0; i < 8; i++) { pieces.push([75, 190]); if (i < 7) pieces.push([20, 900]); }
    pieces.push([600, 310]);
    const iv = split(run(stream(pieces)));
    expect(iv.reps).toHaveLength(8);
    expect(iv.reps.every((r) => !r.pauses)).toBe(true);
  });
  it('a stray 20 s surge in a recovery is not a rep', () => {
    const iv = split(run(stream([[600, 300], [200, 200], [50, 330], [20, 185], [50, 330], [200, 200], [120, 330], [200, 200], [400, 310]])));
    expect(iv.reps).toHaveLength(3);
    expect(iv.title).toBe('3 × 1 km');
    expect(iv.strides).toBeUndefined();
    expect(iv.segments.filter((x) => x.kind === 'recovery')).toHaveLength(2);
  });
  it('"Even reps" is said when the paces are within 3%', () => {
    const iv = split(run(stream([[600, 300], [200, 200], [120, 330], [200, 201], [120, 330], [200, 199], [120, 330], [200, 200], [400, 310]])));
    expect(iv.summary!.note).toMatch(/^Even reps: only \d s\/km between fastest and slowest\.$/);
  });
  it('two sets of different lengths are named as two sets', () => {
    const pieces: [number, number][] = [[600, 300]];
    for (let i = 0; i < 3; i++) pieces.push([200, 200], [120, 330]);
    for (let i = 0; i < 4; i++) pieces.push([75, 188], [90, 340]);
    pieces.push([400, 310]);
    expect(split(run(stream(pieces))).title).toBe('3 × 1 km + 4 × 400 m');
  });
  it('a HYROX session pressed lap by lap is still recognised', () => {
    const laps: Lap[] = [];
    let t = 0;
    for (let i = 0; i < 8; i++) { laps.push({ index: laps.length, startS: t, durationS: 300, distanceM: 1000 }); t += 300; laps.push({ index: laps.length, startS: t, durationS: 240, distanceM: 60 + i * 5 }); t += 240; }
    expect(looksLikeHyrox(laps)).toBe(true);
  });
});
