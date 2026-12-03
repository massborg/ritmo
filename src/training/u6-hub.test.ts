// Update 6, D2 to D4: other sports on the Hub, the all-activity week line, and times written in words.
import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../lib/types';
import { autoPostsLog, logPostId } from './autopost';
import { buildCrossPost, buildHyroxPost, postedPatch } from '../components/HubSync';
import { weekBreakdown } from './you-sports';
import { minutesText } from '../lib/format';
import type { FeedItem } from './feed';

const now = new Date('2026-12-02T18:00:00Z');
const prefs = { autoSince: '2026-11-01T00:00:00Z' };
const bike = (o: Partial<LogEntry> = {}): LogEntry => ({ id: 'b1', kind: 'cross', date: '2026-12-02', at: '2026-12-02T17:20:00Z', sport: 'Bike', minutes: 40, rpe: 4, ...o });
const auto = (e: LogEntry, p: object = prefs) => autoPostsLog(e, { prefs: p, now, doneAt: e.startedAt ?? e.at });

describe('other sports are posted to the Hub automatically', () => {
  it('posts a bike ride, like runs and strength', () => expect(auto(bike())).toBe(true));
  it('skips one under 10 minutes', () => { expect(auto(bike({ minutes: 9 }))).toBe(false); expect(auto(bike({ minutes: 10 }))).toBe(true); });
  it('has its own switch, and follows the main one', () => {
    expect(auto(bike(), { ...prefs, autoPostOther: false })).toBe(false);
    expect(auto(bike(), { ...prefs, autoPost: false })).toBe(false);
    expect(auto(bike(), { ...prefs, autoPostStrength: false })).toBe(true);
  });
  it('never posts one that came from Strava', () => expect(auto(bike({ importId: 'strava-123' }))).toBe(false));
  it('never posts an old one, or one already posted', () => {
    expect(auto(bike({ startedAt: '2026-11-20T08:00:00Z' }))).toBe(false);
    expect(auto(bike({ at: '2026-10-01T08:00:00Z' }))).toBe(false);
    expect(auto(bike({ postId: 'p' }))).toBe(false);
  });
  it('skips a strength session of a minute, and keeps HYROX on the strength switch until it has its own', () => {
    const st = (minutes: number): LogEntry => ({ id: 's', kind: 'strength', date: '2026-12-02', at: '2026-12-02T17:00:00Z', minutes, strength: { title: 'Strength session 1', source: 'free', exercises: [] } });
    expect(auto(st(1))).toBe(false);
    expect(auto(st(32))).toBe(true);
    const hx = { id: 'h', kind: 'hyrox', date: '2026-12-02', at: '2026-12-02T17:00:00Z', hyrox: { id: 'h', title: 'Sim', startedAt: '2026-12-02T16:00:00Z', totalMs: 3376000, segments: [] } } as unknown as LogEntry;
    expect(auto(hx)).toBe(true);
    expect(auto(hx, { ...prefs, autoPostStrength: false })).toBe(false);
    expect(auto(hx, { ...prefs, autoPostStrength: false, autoPostHyrox: true })).toBe(true);
  });
});

describe('the post for another sport', () => {
  const p = buildCrossPost(bike({ durationS: 612, distanceM: 4200, rpe: 2, recorded: true, startedAt: '2026-12-02T17:05:00Z' }), { uid: 'u', id: 'p1', visibility: 'followers' });
  it('carries the sport, time, distance and effort', () => {
    expect(p.title).toBe('Bike');
    expect(p.stats).toMatchObject({ type: 'cross', typeLabel: 'Bike', movingS: 612, cross: { sport: 'Bike', distanceM: 4200, effort: 2 }, device: 'Recorded in Ritmo' });
  });
  it('never counts as running distance', () => expect(p.stats.distanceM).toBe(0));
  it('records its post on the entry itself', () => { const e = { ...bike(), ...postedPatch(bike(), 'p1') }; expect(logPostId(e)).toBe('p1'); });
  it('a HYROX post no longer repeats the total time', () => {
    const hx = { id: 'h', kind: 'hyrox', date: '2026-12-02', at: '', hyrox: { id: 'h', title: 'Sim', startedAt: '2026-12-02T16:00:00Z', totalMs: 3376000, segments: [{ kind: 'run', ms: 300000 }, { kind: 'station', ms: 200000, station: 'skierg' }] } } as unknown as LogEntry;
    expect(buildHyroxPost(hx, { uid: 'u', id: 'p', visibility: 'followers' }).stats.strength!.top.map((x) => x.name)).not.toContain('Total');
  });
});

describe('the week in words', () => {
  const it0 = (type: FeedItem['type'], title: string, distanceM?: number): FeedItem => ({ id: title + Math.random(), type, date: '2026-12-01', at: '', title, line: '', durationS: 1800, distanceM, link: '', load: 0, tag: '' });
  it('names every kind of training', () => {
    const items = [...Array.from({ length: 6 }, () => it0('run', 'Run', 8517)), it0('strength', 'A'), it0('strength', 'B'), it0('cross', 'Bike')];
    expect(weekBreakdown(items, (m) => `${(m / 1000).toFixed(1)} km`)).toBe('6 runs · 51.1 km · 2 strength · 1 bike');
  });
  it('is empty for an empty week', () => expect(weekBreakdown([], () => '')).toBe(''));
});

describe('times in words', () => {
  it('never reads like a clock', () => {
    expect(minutesText(20 * 60)).toBe('20 min');
    expect(minutesText(60)).toBe('1 min');
    expect(minutesText(65 * 60)).toBe('1 h 05 min');
    expect(minutesText(149 * 60)).toBe('2 h 29 min');
  });
});
