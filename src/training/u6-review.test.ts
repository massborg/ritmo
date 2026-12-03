// Update 6, D7: the full-review fixes. The examples are the ones in the brief (2 December and 19 October 2026),
// rebuilt as made-up tracks with the same shape.
import { describe, expect, it } from 'vitest';
import type { Activity, Plan, PlannedSession, Profile, StreamPoint } from '../lib/types';
import { trainingPaces, vdotFromPerformance } from './fitness';
import { hiddenWork, hiddenLabel } from './hidden-work';
import { readinessScore } from './readiness';
import { activityLoad, type LoadDay } from './load';
import { adaptPlan } from './plan';
import { hrSetup } from './fitness';

// A 15:53 5K runner: easy 4:14–4:45/km
const paces = trainingPaces(vdotFromPerformance(5000, 953));
const profile = { name: 'Ryan Example', units: 'km', theme: 'system', daysAvailable: [0, 1, 2, 3, 4, 5, 6], longRunDay: 6, injuries: [], onboarded: true } as unknown as Profile;

/** A track from blocks of [km, pace s/km], one point every 5 seconds */
const track = (blocks: [number, number][]): StreamPoint[] => {
  const out: StreamPoint[] = [{ t: 0, d: 0 }];
  let t = 0, d = 0;
  for (const [km, p] of blocks) { const end = d + km * 1000; while (d < end - 0.01) { const step = Math.min(5 * 1000 / p, end - d); d += step; t += step * p / 1000; out.push({ t, d }); } }
  return out;
};
const runOf = (id: string, start: string, blocks: [number, number][], extra: Partial<Activity> = {}): Activity => {
  const streams = track(blocks), last = streams[streams.length - 1];
  return { id, source: 'strava', sourceIds: {}, startTime: start, name: 'Morning run', sport: 'run', distanceM: Math.round(last.d), durationS: Math.round(last.t), movingS: Math.round(last.t), detailScore: 1, importedAt: '', streams, ...extra } as Activity;
};
// 2 December: planned 7 km easy in race week, ran 15.3 km with 2 × 2 km at about 3:53/km
const dec2 = runOf('dec2', '2026-12-02T07:00:00.000Z', [[5, 272], [2, 233], [1, 285], [2, 233], [5.3, 275]]);
const easy8 = runOf('easy8', '2026-12-01T07:00:00.000Z', [[8, 270]]);

describe('a workout hidden inside an easy day (D7.1)', () => {
  it('finds the 4 km of fast running and labels the run "Easy + 4 km fast"', () => {
    const h = hiddenWork(dec2, paces)!;
    expect(h.fastM).toBeGreaterThanOrEqual(3600);
    expect(h.fastM).toBeLessThanOrEqual(4400);
    expect(Math.round(h.paceS)).toBeGreaterThanOrEqual(230);
    expect(Math.round(h.paceS)).toBeLessThanOrEqual(240);
    expect(hiddenLabel('Easy run', { ...h, fastM: 4000 }, 'km')).toBe('Easy + 4 km fast');
    expect(hiddenLabel('Easy run', { ...h, fastM: 4000 }, 'mi')).toBe('Easy + 2.5 mi fast');
  });
  it('an easy run at easy pace, a few strides, or a run fast all the way is not a hidden workout', () => {
    expect(hiddenWork(easy8, paces)).toBeUndefined();
    expect(hiddenWork(runOf('strides', '2026-12-01T07:00:00.000Z', [[6, 270], [0.4, 200], [0.4, 300], [0.4, 200], [1, 280]]), paces)).toBeUndefined();
    expect(hiddenWork(runOf('tempo', '2026-12-01T07:00:00.000Z', [[1, 270], [8, 225], [0.5, 280]]), paces)).toBeUndefined();
  });
  it('works from the stored sections when the track is not loaded (the run list)', () => {
    const segs = [...Array(12).fill(272), ...Array(5).fill(233), 285, 285, ...Array(5).fill(233), ...Array(14).fill(275)];
    const light = { ...dec2, streams: undefined, derived: { segs } } as unknown as Activity;
    expect(hiddenWork(light, paces)?.fastM).toBeGreaterThanOrEqual(3600);
  });
  it('readiness counts it as the last hard session', () => {
    const now = new Date('2026-12-02T18:00:00.000Z');
    const series: LoadDay[] = [{ date: '2026-12-02', load: 0, ctl: 60, atl: 62, tsb: -2 }];
    const base = { now, series, activities: [easy8, dec2], feedback: [], profile, typeOf: () => 'easy' as const, paces };
    const plain = readinessScore(base).factors.find((f) => f.key === 'recovery')!;
    const flagged = readinessScore({ ...base, hidden: (a) => hiddenWork(a, paces) }).factors.find((f) => f.key === 'recovery')!;
    expect(plain.value).toBe('Recovered');
    expect(flagged.value).toBe('Under 24 h');
    expect(flagged.explain).toMatch(/easy run with 4(\.\d)? km fast/);
  });
  it('load counts the fast part at its own pace when there is no heart rate', () => {
    const hr = hrSetup(profile, [], new Date('2026-12-02T18:00:00.000Z'));
    const flat = activityLoad(dec2, hr, paces.threshold[1]);
    expect(activityLoad(dec2, hr, paces.threshold[1], hiddenWork(dec2, paces))).toBeGreaterThan(flat);
  });

  const session = (id: string, date: string, type: PlannedSession['type'], km: number, extra: Partial<PlannedSession> = {}): PlannedSession => ({
    id, date, type, title: type === 'easy' ? 'Easy run' : type === 'race' ? 'Race day' : 'Threshold: 3 x 2 km', focus: '', purpose: '', howItHelps: '', steps: [], distanceM: km * 1000, durationS: km * 270, phase: 'taper', status: 'planned', ...extra,
  });
  const planOf = (sessions: PlannedSession[]): Plan => ({ id: 'p', createdAt: '', startDate: '2026-11-02', endDate: '2026-12-06', phases: [], sessions, changes: [] } as unknown as Plan);
  const adapt = (plan: Plan) => adaptPlan({ plan, activities: [dec2], feedback: [], profile, today: new Date('2026-12-02T18:00:00'), typeOf: () => 'easy', paces });

  it('race week: the next quality session becomes easy and Plan changes says why', () => {
    const out = adapt(planOf([
      session('wed', '2026-12-02', 'easy', 7, { status: 'done', completedActivityId: 'dec2' }),
      session('thu', '2026-12-03', 'threshold', 8), session('fri', '2026-12-04', 'easy', 5), session('sun', '2026-12-06', 'race', 5),
    ]));
    expect(out.sessions.find((s) => s.id === 'thu')!.type).toBe('easy');
    expect(out.sessions.find((s) => s.id === 'sun')!.type).toBe('race');
    const c = out.changes.find((x) => x.id === 'harder:wed')!;
    expect(c.summary).toMatch(/easy run had 4\.\d km at 3:5\d\/km in it, so it counts as a hard day\. It is race week/);
    expect(out.changes.filter((x) => x.id.startsWith('harder:'))).toHaveLength(1);
  });
  it('quality three days later stays, with a note to keep the next days easy', () => {
    const out = adapt(planOf([
      session('wed', '2026-12-02', 'easy', 7, { status: 'done', completedActivityId: 'dec2' }),
      session('thu', '2026-12-03', 'easy', 8), session('sat', '2026-12-05', 'threshold', 10),
    ]));
    expect(out.sessions.find((s) => s.id === 'sat')!.type).toBe('threshold');
    expect(out.changes.find((x) => x.id === 'harder:wed')!.summary).toMatch(/keep the next two days truly easy/);
  });
});

describe('glitch best efforts (D7.2)', () => {
  // A 15:53 5K race on 8 November; an easy run on 19 October whose GPS jumped
  const race = runOf('race', '2026-11-08T09:00:00.000Z', [[5, 190.6]], { isRace: true, name: '5K race' });
  const easy = { ...runOf('oct19', '2026-10-19T07:00:00.000Z', [[12, 275]]), streams: undefined, derived: { v: 1, be: { 400: 54, 1000: 150, 1609: 262, 3000: 558, 5000: 1340 } } } as unknown as Activity;
  const reps = { ...runOf('reps', '2026-10-27T07:00:00.000Z', [[12, 260]]), streams: undefined, derived: { v: 1, be: { 400: 68, 1000: 176, 1609: 290, 3000: 560 } } } as unknown as Activity;

  it('a best effort over 3% faster than the races predict is left out, and the next best run takes its place', async () => {
    const { personalBests, leftOutPbs } = await import('./insights');
    const pbs = personalBests([race, easy, reps]);
    // 2:30 for 1 km and 4:22 for a mile are faster than a 15:53 runner can run; 2:56 in a session is real
    expect(pbs.find((p) => p.label === '1 km')).toMatchObject({ activityId: 'reps', timeS: 176 });
    expect(pbs.find((p) => p.label === '1 mile')).toMatchObject({ activityId: 'reps', timeS: 290 });
    expect(pbs.find((p) => p.label === '5K')).toMatchObject({ activityId: 'race', fromRace: true });
    const out = leftOutPbs([race, easy, reps]);
    expect(out.map((x) => `${x.label} ${x.by}`)).toEqual(['1 km ritmo', '1 mile ritmo']);
  });
  it('"Not a real PB" leaves one out by hand, "It is real" brings one back, and with no race nothing is left out', async () => {
    const { personalBests, leftOutPbs } = await import('./insights');
    expect(personalBests([easy, reps]).find((p) => p.label === '1 km')).toMatchObject({ activityId: 'oct19' });
    const marked = { ...reps, noPb: [1000] } as Activity;
    expect(personalBests([race, easy, marked]).find((p) => p.label === '1 km')).toMatchObject({ activityId: 'race' });
    expect(leftOutPbs([race, easy, marked]).filter((x) => x.by === 'runner').map((x) => x.activityId)).toEqual(['reps']);
    const real = { ...easy, okPb: [1000] } as Activity;
    expect(personalBests([race, real, reps]).find((p) => p.label === '1 km')).toMatchObject({ activityId: 'oct19', timeS: 150 });
  });
  it('a rejected effort does not feed fitness either', async () => {
    const { effortOf } = await import('./derive');
    expect(effortOf({ ...easy, noPb: [3000] } as Activity, 3000)).toBeUndefined();
    expect(effortOf(easy, 3000)).toBe(558);
  });
});

describe('taper-aware readiness (D7.3)', () => {
  const now = new Date('2026-12-02T07:30:00.000Z');
  const series: LoadDay[] = [{ date: '2026-12-02', load: 0, ctl: 60, atl: 45, tsb: 15 }];
  const race = (date: string, priority: 'A' | 'B' | 'C') => ({ id: 'r', name: 'Valencia 10K', date, distanceM: 10000, priority }) as never;
  const base = { now, series, activities: [easy8], feedback: [], profile, typeOf: () => 'easy' as const, paces };
  it('in the 7 days before an A or B race the label is the taper, whatever the score', () => {
    for (const p of ['A', 'B'] as const) {
      const r = readinessScore({ ...base, race: race('2026-12-06', p) });
      expect(r.word).toBe('Taper: keep it easy');
      expect(r.line).toBe('Race in 4 days: rest and stay fresh.');
      expect(r.summary).toMatch(/^Valencia 10K is in 4 days\. The training is done/);
      expect(r.taper).toEqual({ days: 4, race: 'Valencia 10K' });
      expect(r.line.split(' ').length).toBeLessThanOrEqual(8);
    }
    expect(readinessScore({ ...base, race: race('2026-12-03', 'A') }).line).toBe('Race in 1 day: rest and stay fresh.');
  });
  it('not for a C race, a race more than a week away, race day itself, or while unwell', () => {
    expect(readinessScore({ ...base, race: race('2026-12-06', 'C') }).taper).toBeUndefined();
    expect(readinessScore({ ...base, race: race('2026-12-10', 'A') }).taper).toBeUndefined();
    expect(readinessScore({ ...base, race: race('2026-12-02', 'A') }).taper).toBeUndefined();
    const ill = readinessScore({ ...base, race: race('2026-12-06', 'A'), profile: { ...profile, illnessUntil: '2026-12-03' } as Profile });
    expect(ill.taper).toBeUndefined();
    expect(ill.word).not.toBe('Taper: keep it easy');
  });
});

describe('free workouts do not move the strength plan (D7.4)', () => {
  it('only a planned session, or the plan\'s workout played in Ritmo, moves progression', async () => {
    const { movesStrengthPlan } = await import('./strength-load');
    expect(movesStrengthPlan({ source: 'ritmo', sessionId: 's1' })).toBe(true);
    expect(movesStrengthPlan({ source: 'manual', sessionId: 's1' })).toBe(true);
    expect(movesStrengthPlan({ source: 'ritmo' })).toBe(true);
    expect(movesStrengthPlan({ source: 'free' })).toBe(false);
    expect(movesStrengthPlan({ source: 'manual' })).toBe(false);
    expect(movesStrengthPlan(undefined)).toBe(false);
  });
  it('a free workout starts from its own last time and target, or the plan\'s when that is newer', async () => {
    const { freeView } = await import('./strength');
    const plan = { reps: 8, load: 20, next: 'up' as const, at: '2026-11-20T10:00:00Z', target: { reps: 9, load: 20, note: '' } };
    const free = { reps: 12, load: 10, next: 'up' as const, at: '2026-11-25T10:00:00Z', target: { reps: 13, load: 10, note: '' } };
    const v = freeView({ progress: { squat: plan, lunge: plan }, last: { squat: { reps: 8, load: 20 }, lunge: { reps: 8, load: 20 } }, freeProgress: { squat: free, lunge: { ...free, at: '2026-11-01T10:00:00Z' } }, freeLast: { squat: { reps: 12, load: 10 }, lunge: { reps: 12, load: 10 } } });
    expect(v.progress?.squat.target?.reps).toBe(13);
    expect(v.last?.squat.load).toBe(10);
    expect(v.progress?.lunge.target?.reps).toBe(9);
    expect(v.last?.lunge.load).toBe(20);
  });
});

describe('data sources and small fixes (D7.5, D7.6)', () => {
  const copy = (id: string, source: string, extra: Partial<Activity> = {}): Activity => ({ id, source, sourceIds: { [source]: id }, startTime: '2026-12-01T07:00:00.000Z', name: 'Run', sport: 'run', distanceM: 10000, durationS: 2700, movingS: 2700, detailScore: 1, importedAt: '', ...extra } as unknown as Activity);
  it('Garmin comes first, and the copy that stays takes the laps and heart rate only the other has', async () => {
    const { merge: mergeActivities } = await import('../data/integration');
    const health = copy('h', 'health_connect', { detailScore: 3, avgHr: 150, startTime: '2026-12-01T07:01:30.000Z', distanceM: 10150 });
    const garmin = copy('g', 'garmin', { detailScore: 2, laps: [{ index: 0, startS: 0, durationS: 1350, distanceM: 5000 }, { index: 1, startS: 1350, durationS: 1350, distanceM: 5000 }] as never });
    const out = mergeActivities([health], [garmin]).activities;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source: 'garmin', avgHr: 150 });
    expect(out[0].laps).toHaveLength(2);
    // ...and the other way round: Garmin already there stays, and gains nothing it has
    const back = mergeActivities([garmin], [health]).activities;
    expect(back[0]).toMatchObject({ source: 'garmin', avgHr: 150 });
  });
  it('nothing moves from a Strava copy into a run from another source', async () => {
    const { fillGaps } = await import('../data/integration');
    const strava = copy('s', 'strava', { avgHr: 150 });
    expect(fillGaps(copy('u', 'upload'), strava).avgHr).toBeUndefined();
    expect(fillGaps(strava, copy('u', 'upload', { avgCadence: 180 })).avgCadence).toBe(180);
  });
  it('the 5K estimate is the race it is based on: 15:53, not 15:55', async () => {
    const { predictRace, predictTime } = await import('./fitness');
    // GPS read the race as 4.99 km, so the fitness number is a touch low
    const race = runOf('race', '2026-11-08T09:00:00.000Z', [[4.99, 191]], { isRace: true });
    const vdot = vdotFromPerformance(race.distanceM, race.movingS);
    expect(Math.round(predictTime(vdot, 5000))).toBeGreaterThan(953);
    expect(predictRace(vdot, 5000, [race], new Date('2026-12-02T12:00:00Z')).timeS).toBe(953);
    // Another distance keeps the model
    expect(predictRace(vdot, 10000, [race], new Date('2026-12-02T12:00:00Z')).timeS).toBe(predictTime(vdot, 10000));
  });
  it('the Coach greets by first name', async () => {
    const { firstName } = await import('../lib/format');
    expect(firstName('Ryan Example')).toBe('Ryan');
    expect(firstName('  Ryan  ')).toBe('Ryan');
    expect(firstName(undefined)).toBe('');
  });
  it('the typical week has easy days of different lengths, shorter after quality and the long run', async () => {
    const { easyWeights } = await import('./generator');
    const roles = ['q1', 'easy', 'easy', 'q2', 'easy', 'long', 'easy'];
    const w = easyWeights(roles, 12, 20);
    // Tue, Fri and Sun follow hard days; Wed does not
    expect(w.get(1)).toBeLessThan(1);
    expect(w.get(2)).toBeGreaterThan(1);
    expect([1, 2, 4, 6].reduce((t, d) => t + 12 * w.get(d)!, 0)).toBeCloseTo(48, 5);
    // Every easy run already at its cap (17 km each): still not all the same
    const capped = easyWeights(roles, 17, 17);
    expect(17 * capped.get(1)!).toBeCloseTo(15.3, 5);
    expect(17 * capped.get(2)!).toBe(17);
  });
});
