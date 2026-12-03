// Update 6, D5: several races at once. A (main), B (tune-up), C (training).
import { describe, expect, it } from 'vitest';
import type { Plan, Profile, Race } from '../lib/types';
import { generatePlan } from './generator';
import { trainingPaces } from './fitness';
import { addDays, parseYmd, startOfWeek, ymd } from '../lib/format';
import { MINI_TAPER, RECOVERY, raceChecks, raceEffect, treatedAs } from './multi-race';

const P = trainingPaces(55);
const MONDAY = new Date('2026-11-09T08:00:00');
const profile = { name: 'Sam', units: 'km', theme: 'system', daysAvailable: [0, 1, 2, 3, 4, 5, 6], longRunDay: 6, injuries: [], onboarded: true, experience: 'experienced', training: { daysPerWeek: 6, weeklyKm: 60, peakKm: 70, startMode: 'monday' } } as unknown as Profile;
const race = (id: string, name: string, date: string, distanceM: number, priority: 'A' | 'B' | 'C', extra: Partial<Race> = {}): Race => ({ id, name, date, distanceM, courseType: 'road', priority, ...extra });
const day = (weeks: number, dow = 6) => ymd(addDays(MONDAY, weeks * 7 + dow));
// A half marathon in 14 weeks (Sunday), a 10K B race at week 6, a 5K C race at week 2
const A = race('a', 'City Half', day(13), 21097.5, 'A');
const B = race('b', 'Autumn 10K', day(5), 10000, 'B');
const C = race('c', 'parkrun', day(1, 5), 5000, 'C');
const gen = (others: Race[], a: Race = A): Plan => {
  const r = generatePlan({ today: MONDAY, profile, race: a, paces: P, recentWeeklyKm: 60, longestRecentKm: 20, vdot: 55, otherRaces: others });
  if (!r.ok) throw new Error(r.problem.message + JSON.stringify((r.problem as { issues?: string[] }).issues ?? []));
  return r.plan;
};
const shape = (p: Plan, from: string, to: string) => p.sessions.filter((s) => s.date >= from && s.date <= to).map((s) => `${s.date} ${s.type} ${Math.round(s.distanceM / 100) / 10}`);
const weekOf = (d: string) => ymd(startOfWeek(parseYmd(d)));
const kmOf = (p: Plan, wk: string) => p.sessions.filter((s) => s.date >= wk && s.date <= ymd(addDays(parseYmd(wk), 6))).reduce((t, s) => t + s.distanceM / 1000, 0);
const EASY = ['easy', 'recovery', 'rest'];

describe('half marathon A in 14 weeks, 10K B at week 6, 5K C at week 2', () => {
  const plain = gen([]);
  const plan = gen([B, C]);
  const at = (d: string) => plan.sessions.find((s) => s.date === d)!;
  const off = (d: string, n: number) => ymd(addDays(parseYmd(d), n));

  it('the peak week, and every week away from the races, is unchanged', () => {
    const peak = [...plain.weeks!].sort((a, b) => b.targetKm - a.targetKm)[0];
    expect(shape(plan, peak.start, off(peak.start, 6))).toEqual(shape(plain, peak.start, off(peak.start, 6)));
    expect(plan.weeks!.find((w) => w.start === peak.start)!.targetKm).toBe(peak.targetKm);
    // Everything after the B race's recovery is the A plan
    const after = off(B.date, RECOVERY['10K'] + 1);
    expect(shape(plan, after, A.date)).toEqual(shape(plain, after, A.date));
    expect(at(A.date).type).toBe('race');
  });
  it('the B race: on its day, a 3-day taper, a sharpener at race pace, 4 easy days after', () => {
    expect(at(B.date)).toMatchObject({ type: 'race', title: 'Autumn 10K', forRace: { priority: 'B', what: 'race' } });
    for (let k = 1; k <= MINI_TAPER['10K']; k++) expect(EASY).toContain(at(off(B.date, -k)).type);
    for (let k = 1; k <= RECOVERY['10K']; k++) expect(EASY).toContain(at(off(B.date, k)).type);
    expect(at(off(B.date, 1)).type).toBe('rest');
    const wk = plan.sessions.filter((s) => s.date >= weekOf(B.date) && s.date < B.date);
    const sharp = wk.filter((s) => s.forRace?.what === 'sharpener');
    expect(sharp).toHaveLength(1);
    expect(sharp[0].title).toBe('Race-pace sharpener: 4 x 1 km');
    expect(wk.some((s) => s.type === 'long')).toBe(false);
    // Only one hard session before the race that week
    expect(wk.filter((s) => ['threshold', 'vo2max', 'tempo', 'hills'].includes(s.type))).toHaveLength(1);
  });
  it('the B week is 25% under its target, and the kilometres are not made up afterwards', () => {
    const wk = weekOf(B.date);
    const before = plain.weeks!.find((w) => w.start === wk)!.targetKm;
    const now = plan.weeks!.find((w) => w.start === wk)!.targetKm;
    expect(now).toBeLessThanOrEqual(Math.round(before * 0.75) + 1);
    expect(now).toBeGreaterThanOrEqual(Math.round(before * 0.6));
    expect(kmOf(plan, wk)).toBeLessThanOrEqual(before * 0.75 + 1);
    // No later week is bigger than the A plan had it
    for (const w of plan.weeks!) expect(w.targetKm).toBeLessThanOrEqual(plain.weeks!.find((x) => x.start === w.start)!.targetKm);
  });
  it('the C race replaces that week\'s quality, with no taper, and the week\'s target stays', () => {
    expect(at(C.date)).toMatchObject({ type: 'race', forRace: { priority: 'C', what: 'race' } });
    const wk = weekOf(C.date), end = off(wk, 6);
    const hardBefore = plain.sessions.filter((s) => s.date >= wk && s.date <= end && ['threshold', 'vo2max', 'tempo', 'hills'].includes(s.type)).length;
    const hardNow = plan.sessions.filter((s) => s.date >= wk && s.date <= end && ['threshold', 'vo2max', 'tempo', 'hills'].includes(s.type)).length;
    expect(hardNow).toBe(Math.max(0, hardBefore - 1));
    expect(EASY).toContain(at(off(C.date, -1)).type);
    expect(EASY).toContain(at(off(C.date, 1)).type);
    // No taper: two days before is whatever the plan had
    expect(at(off(C.date, -3)).type).toBe(plain.sessions.find((s) => s.date === off(C.date, -3))!.type);
    expect(plan.weeks!.find((w) => w.start === wk)!.targetKm).toBe(plain.weeks!.find((w) => w.start === wk)!.targetKm);
  });
  it('one Plan changes entry per race says what changed', () => {
    const entries = plan.changes.filter((c) => c.reason === 'race');
    expect(entries.map((c) => c.id).sort()).toEqual(['race:b', 'race:c']);
    expect(entries.find((c) => c.id === 'race:b')!.summary).toMatch(/Autumn 10K on .* is a tune-up race: 3 easy days before, with a race-pace sharpener on \w+, and 4 easy days after\. That week is about 25% lighter/);
    expect(entries.find((c) => c.id === 'race:c')!.summary).toMatch(/parkrun on .* is a training race: it replaces .* that week\. Easy the day before and the day after, no taper/);
  });
  it('changing B to C re-plans only that week and the recovery days', () => {
    const asC = gen([{ ...B, priority: 'C' }, C]);
    const from = weekOf(B.date), to = off(B.date, RECOVERY['10K']);
    expect(shape(asC, plan.startDate, off(from, -1))).toEqual(shape(plan, plan.startDate, off(from, -1)));
    expect(shape(asC, off(to, 1), A.date)).toEqual(shape(plan, off(to, 1), A.date));
    expect(shape(asC, from, to)).not.toEqual(shape(plan, from, to));
    // As a C race the week keeps its target
    expect(asC.weeks!.find((w) => w.start === from)!.targetKm).toBe(plain.weeks!.find((w) => w.start === from)!.targetKm);
  });
});

describe('clashes come back as warnings, with options', () => {
  const today = ymd(MONDAY);
  it('a marathon B four weeks before a marathon A: a warning and two options', () => {
    const a = race('a', 'Valencia Marathon', day(13), 42195, 'A'), b = race('b', 'Autumn Marathon', day(9), 42195, 'B');
    const w = raceChecks([a, b], today).find((x) => x.id === 'two-marathons:b')!;
    expect(w.text).toMatch(/Autumn Marathon is a marathon 4 weeks before Valencia Marathon/);
    expect(w.options!.map((o) => o.label)).toEqual(['Run it as a long run', 'Make Autumn Marathon the A race']);
    // Run as a long run: no race effort, no taper
    const plan = gen([{ ...b, asLongRun: true }], a);
    const s = plan.sessions.find((x) => x.date === b.date)!;
    expect(s).toMatchObject({ type: 'long', title: 'Autumn Marathon as a long run' });
    expect(plan.changes.find((c) => c.id === 'race:b')!.summary).toMatch(/run as a long run, not raced/);
  });
  it('a B race inside the A taper is planned as a C race, and says so', () => {
    const b = race('b', 'Tune-up 5K', ymd(addDays(parseYmd(A.date), -8)), 5000, 'B');
    expect(treatedAs(b, A)).toBe('C');
    expect(raceChecks([A, b], today).map((w) => w.id)).toContain('in-taper:b');
    expect(raceEffect(b, A)).toMatch(/Planned as a C race/);
    const plan = gen([b]);
    expect(plan.sessions.find((x) => x.date === b.date)!.forRace).toMatchObject({ priority: 'C' });
  });
  it('two A races too close, a race in the last week, two races within 6 days, and no A race', () => {
    const a2 = race('a2', 'Spring 10K', ymd(addDays(parseYmd(A.date), 21)), 10000, 'A');
    const close = raceChecks([A, a2], today).find((w) => w.id.startsWith('a-close'))!;
    expect(close.options!.map((o) => o.label)).toEqual(['Make City Half a B race', 'Make Spring 10K a B race']);
    const last = race('l', 'Fun run', ymd(addDays(parseYmd(A.date), -4)), 5000, 'C');
    expect(raceChecks([A, last], today).map((w) => w.id)).toEqual(['last-week:l']);
    const c2 = race('c2', 'Club 5K', ymd(addDays(parseYmd(C.date), 3)), 5000, 'C');
    expect(raceChecks([A, C, c2], today).map((w) => w.id)).toEqual(['close:c:c2']);
    expect(raceChecks([B, C], today)[0]).toMatchObject({ id: 'no-a' });
    expect(raceChecks([A, B, C], today)).toEqual([]);
  });
  it('a HYROX race can be a B race in a running plan', () => {
    const hx = race('h', 'HYROX Milan', day(5), 8000, 'B', { kind: 'hyrox' });
    const plan = gen([hx]);
    expect(plan.sessions.find((x) => x.date === hx.date)).toMatchObject({ type: 'race', title: 'HYROX Milan', hyrox: { kind: 'race' } });
    expect(plan.sessions.find((x) => x.date === ymd(addDays(parseYmd(hx.date), 1)))!.type).toBe('rest');
  });
});
