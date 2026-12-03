// Which runs are posted to the Hub automatically (update 2, §6).
// - Every run that does not come from Strava: recorded in Ritmo, uploaded files, Health, a Garmin connection, by hand.
// - Never a Strava run (Strava's rules allow showing a runner's Strava data only to that runner).
// - Only runs from when automatic posting started, and only recent ones, so importing years of history never floods
//   the feed. A run the runner explicitly asked to share (by uploading its original file) is posted whatever its date.
// - The runner's choices: off altogether, no races, no short runs.
import type { Activity, HubPrefs, LogEntry, Profile, SessionType } from '../lib/types';

/** The Hub consent text version. 2026-11b added automatic posting; runners who agreed to the earlier text ("nothing is
 *  posted automatically") are asked once before any run is posted automatically. */
export const HUB_CONSENT_VERSION = '2026-11b';
/** Whether runs are posted automatically: the runner's choice, otherwise on for those who agreed to the current text */
export const autoPostOn = (p: Pick<Profile, 'hub' | 'consents'>) => p.hub?.autoPost ?? p.consents?.hubSharing?.version === HUB_CONSENT_VERSION;
/** A runner who joined before automatic posting existed and has not chosen yet */
export const autoPostUndecided = (p: Pick<Profile, 'hub' | 'consents'>) => !!p.consents?.hubSharing?.granted && p.hub?.autoPost === undefined && p.consents.hubSharing.version !== HUB_CONSENT_VERSION;

export const RECENT_DAYS = 3;
export const DEFAULT_TRIM_M = 200;

export function autoPostCandidates(o: { runs: Activity[]; prefs?: HubPrefs; now: Date; posted: Set<string>; typeOf: (a: Activity) => SessionType }): Activity[] {
  const p = o.prefs ?? {};
  const asked = new Set(p.shareIds ?? []);
  if (p.autoPost === false && !asked.size) return [];
  const since = p.autoSince;
  return o.runs.filter((a) => {
    if (o.posted.has(a.id) || a.deletedAt || a.source === 'strava' || a.source === 'sample') return false;
    if (asked.has(a.id)) return true;
    if (p.autoPost === false || !since || a.hidden) return false;
    if (a.startTime < since && (a.importedAt ?? '') < since) return false;
    if (o.now.getTime() - new Date(a.startTime).getTime() > RECENT_DAYS * 86400e3) return false;
    if (p.skipRaces && (a.isRace || ['race', 'timetrial'].includes(o.typeOf(a)))) return false;
    if (p.skipUnderKm && a.distanceM < p.skipUnderKm * 1000) return false;
    return true;
  });
}

/** Shortest sessions posted automatically (update 6, D2 and D4): a strength session of a minute is a mis-tap, and a
 *  five-minute spin is not news. Posting one by hand is always possible. */
export const MIN_AUTO_STRENGTH_MIN = 5;
export const MIN_AUTO_OTHER_MIN = 10;
/** The Hub post a logged session already has */
export const logPostId = (e: LogEntry): string | undefined => e.postId ?? e.strength?.postId ?? e.hyrox?.postId;
export const logMinutes = (e: LogEntry): number => e.hyrox ? Math.round(e.hyrox.totalMs / 60000) : e.minutes ?? Math.round((e.durationS ?? 0) / 60);

/** Whether a logged session (strength, HYROX or another sport) is posted automatically. `doneAt` is when it took
 *  place. Each kind has its own switch; all follow the main one. Nothing that came from Strava is ever posted. */
export function autoPostsLog(e: LogEntry, o: { prefs?: HubPrefs; now: Date; doneAt: string }): boolean {
  const p = o.prefs ?? {};
  if (p.autoPost === false || !p.autoSince || logPostId(e)) return false;
  if (/^strava/i.test(e.importId ?? '')) return false;
  // Only recent sessions, by when they were done (not when they were typed in): logging an old workout or an old
  // race result never floods the feed
  if (e.at < p.autoSince || o.now.getTime() - new Date(o.doneAt).getTime() >= RECENT_DAYS * 86400e3) return false;
  if (e.kind === 'strength') return !!e.strength && p.autoPostStrength !== false && logMinutes(e) >= MIN_AUTO_STRENGTH_MIN;
  if (e.kind === 'hyrox') return !!e.hyrox && (p.autoPostHyrox ?? p.autoPostStrength) !== false;
  if (e.kind === 'cross') return p.autoPostOther !== false && logMinutes(e) >= MIN_AUTO_OTHER_MIN;
  return false;
}
