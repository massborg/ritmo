import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Activity, CoachMessage, Lap, LogEntry, StrengthLog, StreamPoint, Plan, PlanAdjust, PlannedSession, Profile, Race, SessionFeedback, SessionType, SourceKind } from '../lib/types';
import { combineRuns, forStats, withDistance } from '../data/quality';
import { inWeatherWindow, requestWeather } from '../data/weather';
import { duration, addDays, daysBetween, pace as fmtPace, parseYmd, startOfWeek, uid, ymd, runDay } from '../lib/format';
import {
  type AppData, clearCoachInCloud, clearLegacy, clearUserCache, deleteAccount, deleteOtherPlans, deleteRaceInCloud, deleteRunExtrasInCloud, deleteRunsInCloud, emptyData, friendlyError,
  actPrint, type CachedData, deriveMissing, loadLegacy, loadUserCache, markPulled, newPushState, pullFromCloud, pushActivities, pushToCloud, saveUserCache,
  pullProfile, profileVersion, ProfileConflict, type CacheBase,
} from '../data/store';
import { merge3 } from '../data/merge';
import { generateSample, SAMPLE_PROFILE, SAMPLE_TODAY } from '../data/sample';
import { detailScore, merge, mergeWithRemoved } from '../data/integration';
import { type CrossImport, type ParsedFile, parseFiles } from '../data/parsers';
import { setClosing, supabase } from '../data/supabase';
import { avatarDataUrl, avatarUrl, removeAvatar, smallAvatarPath, uploadAvatar, uploadSmallAvatar } from '../data/avatar';
import { deletePost as hubDeletePost, forgetPhoto, setHubPhoto } from '../data/hub';
import { disablePush, refreshPush } from '../data/push';
import { healthKind, isNative, requestHealthAccess, syncHealth } from '../data/health';
import { disconnectGarmin, finishGarminConnect, garminConnected, pullGarminInbox, startGarminConnect } from '../data/garmin';
import { disconnectStrava, finishStravaConnect, isStravaRun, pullStravaInbox, requestStravaSync, startStravaConnect, stravaConnected } from '../data/strava';
import { estimateFitness, type FitnessEstimate, hrSetup, likelyRace, type HrSetup, hrZones, trainingPaces, type TrainingPaces, hrCheck, type HrCheck } from '../training/fitness';
import { type LoadDay, loadSeries, type Readiness } from '../training/load';
import { raceRunFor, raceResultS } from '../training/insights';
import { mainRace, raceWordOf } from '../training/multi-race';
import { hiddenWork, hiddenLabel, type HiddenWork } from '../training/hidden-work';
import { asReadiness, readinessScore, type ReadinessScore } from '../training/readiness';
import { analyse, type Analysis, classify, type Zones, TYPE_LABEL, SESSION_SHORT } from '../training/analysis';
import { DERIVED_VERSION } from '../training/derive';
import { groupIndex, groupRuns, type RunGroup } from '../training/sessions';
import { fitPlan, plannedNum, weekDoneForPlan, weekTarget, type WeekTarget } from '../training/session-view';
import { applyEdit, resetEdit, type SessionEdit } from '../training/edit-session';
import { exById, nextAfter, registerCustom, type CustomExercise, type StrengthPlan } from '../training/strength';
import { sessionMinutes, type HyroxPrefs, type HyroxSession } from '../hyrox/hyrox';
import { movesStrengthPlan, doubleProgression, freeName, newerLogged, nextSessionName, toggleFavourite, type StrengthTemplate, type TemplateExercise } from '../training/strength-load';
import { activeNiggle, applyBody, areaLabel, injuryMode, painRule, stepNow, type BodyCheckin, type BodyState, DISCLAIMER, redFlags, stepUnlocked, textRedFlags, WHEN_LABEL } from '../training/body';
import { STRIDE_RULE } from '../training/intervals';
import { checkIn as injuryCheck, correctDetails, heal, injuryLabel, reopen, startingStep, type CheckResult, type Injury, type InjuryDay, type RunBehaviour } from '../training/injury';
import { canRestore, mergeRebuild } from '../training/rebuild';
import { adaptPlan, buildStarterPlan, dropMissed, restoreAdjusted, moveSession as movePlanSession, swapSession, type SwapKind } from '../training/plan';
import { generatePlan, type PlanProblem } from '../training/generator';
import { raceReadiness, type RaceReadiness } from '../training/insights';
import { fitnessStage, type StageInfo } from '../training/stage';
import { ask, askBody, type CoachContext } from '../coach/coach';
import { logOut } from './auth';

export interface ImportState {
  running: boolean;
  done: number;
  total: number;
  label: string;
  result?: { found: number; added: number; replaced: number; duplicates: number; skipped: ParsedFile['skipped']; /** Other sports saved as cross-training */ cross?: number };
  error?: string;
}

export interface ManualRun {
  date: string;
  durationS: number;
  distanceM: number;
  feel: SessionFeedback['feel'];
  rpe?: number;
  pain: SessionFeedback['pain'];
  notes?: string;
  sessionId?: string;
  avgHr?: number;
  reps?: Activity['reps'];
  media?: string[];
  /** Start time of day (HH:MM), when known */
  time?: string;
}


interface Derived {
  /** The plan to keep in storage: Ritmo's own adaptations and the full change log, but never the injury changes,
   *  which are applied on top each time (so the original sessions come back when the injury is over) */
  planToStore?: Plan;
  today: Date;
  hr: HrSetup;
  zones: Zones;
  fitness?: FitnessEstimate;
  paces?: TrainingPaces;
  stage: StageInfo;
  series: LoadDay[];
  readiness: Readiness;
  /** Today's readiness score with its factors (brief 4A) */
  readinessToday: ReadinessScore;
  /** This week's target (the adapted sessions added up), and why it is lower than planned */
  weekTarget: WeekTarget;
  plan?: Plan;
  todaySession?: PlannedSession;
  typeOf: (a: Activity) => SessionType;
  /** Heart-rate zones look set too low (a run above max HR, or easy runs reading Z3): suggest checking them */
  hrIssue?: HrCheck;
  /** The run's label on every screen, e.g. "Easy run · swapped from intervals" */
  labelOf: (a: Activity) => string;
  /** Fast running hidden inside an easy run, if any (update 6, D7.1) */
  hiddenOf: (a: Activity) => HiddenWork | undefined;
  /** The planned session this run completed or replaced */
  sessionOfRun: (activityId: string) => PlannedSession | undefined;
  aRace?: Race;
  nextRace?: Race;
  aRaceReadiness?: RaceReadiness;
  typicalMovingS: number;
  /** One source of truth for the numbers every screen and the coach show */
  athlete: AthleteState;
  /** The session a run belongs to (warm-up, main run and cool-down saved as separate files) */
  groupOf: (id: string) => RunGroup | undefined;
}

export interface AthleteState {
  runCount: number;
  totalM: number;
  /** Monday to today */
  weekM: number;
  /** This week's distance that counts against the plan's week target: since the plan started, when that was mid-week */
  weekPlanM: number;
  weekRuns: number;
  lastRun?: Activity;
  /** Plan sessions dated today or earlier (the ones that can be done so far) */
  planDueSoFar: number;
  planDoneSoFar: number;
  planStart?: string;
}

interface Ctx extends Derived {
  authReady: boolean;
  session: Session | null;
  recovering: boolean;
  ready: boolean;
  loadError?: string;
  data: AppData;
  syncError?: string;
  legacyOffer?: { runs: number; races: number };
  importState: ImportState;
  coachBusy: boolean;
  retryLoad: () => void;
  acceptLegacy: () => Promise<void>;
  dismissLegacy: (discard: boolean) => Promise<void>;
  loadSample: () => void;
  startFresh: () => void;
  /** End of setup: save the plan (if any) and mark setup complete */
  finishSetup: (plan?: Plan) => void;
  importFiles: (files: File[]) => Promise<void>;
  logManualRun: (r: ManualRun) => string;
  updateProfile: (p: Partial<Profile>) => void;
  saveRace: (r: Race) => void;
  deleteRace: (id: string) => void;
  saveRaces: (list: Race[], remove?: string[]) => void;
  previewRaces: (list: Race[], remove?: string[]) => { changed: number; lines: string[]; problem?: string } | undefined;
  logFeedback: (f: SessionFeedback) => void;
  buildMyPlan: () => string | undefined;
  rebuildMyPlan: (o?: { from?: 'tomorrow'; why?: string }) => { ok: true } | { ok: false; message: string };
  restorePreviousPlan: () => void;
  markRebuildSeen: () => void;
  moveSession: (sessionId: string, toDate: string) => void;
  linkRunToSession: (activityId: string, sessionId: string) => void;
  /** Body: save a check-in (red flags are worked out here, by rules); returns the red flags found */
  addBodyCheckin: (c: Omit<BodyCheckin, 'id' | 'at' | 'redFlags'>, report?: { running: RunBehaviour; seenPhysio?: boolean; editing?: boolean }) => string[];
  /** The short daily check-in for the injury being looked after (update 4): applies the progression rules */
  /** Mark a part of a run on Splits as warm-up, stride, interval, recovery or cool-down (undefined: back to automatic).
   *  Kept with the run; a correction about strides also tunes what counts as a stride for this runner. */
  markSegment: (activityId: string, key: string, kind: 'warmup' | 'stride' | 'run' | 'recovery' | 'cooldown' | undefined, part?: { timeS: number; distanceM: number; was: string }) => void;
  injuryCheckIn: (day: Omit<InjuryDay, 'date'>) => { result?: CheckResult; flags: string[] };
  /** "It feels healed": end the injury, ease back in or go straight back, and rebuild the plan from today */
  healInjury: (how: 'ease' | 'straight') => void;
  /** "It's back", within 30 days: the same injury again at the last step reached */
  reopenInjury: (id: string, pain: number) => void;
  updateBody: (patch: Partial<BodyState>) => void;
  /** Save a run recorded with the Run tab; returns its id */
  saveRecordedRun: (r: { startedAt: number; streams: StreamPoint[]; movingS: number; elapsedS: number; distanceM: number; laps: Lap[]; sessionId?: string; gaps?: Activity['gpsGaps'] }) => string;
  skipSession: (sessionId: string) => void;
  /** A feature switched on for this account (Run, Hub, share cards, Body); never in sample mode */
  hasFlag: (f: 'run_tab' | 'hub' | 'share_cards' | 'body' | 'garmin' | 'strava') => boolean;
  /** Mark runs as races (true), not races (false), or back to automatic detection (null) */
  setRaceFlag: (ids: string[], race: boolean | null) => void;
  setPbFlag: (id: string, m: number, real: boolean | null) => void;
  /** Data-quality tools: merge two copies of a run, leave a run out of stats, choose its shoe, correct its distance */
  mergeRuns: (a: Activity, b: Activity) => Promise<string | undefined>;
  setRunHidden: (id: string, hidden: boolean) => void;
  /** Delete a run (update 2, §8). Hand-entered runs go completely; imported runs are deleted from Ritmo only and
   *  remembered, so a sync does not bring them back. Undo is offered for 10 seconds. */
  deleteRun: (id: string) => void;
  /** The run just deleted, while Undo is still offered */
  undoableDelete?: Activity;
  undoDelete: () => void;
  /** Bring back an imported run that was deleted ("Re-import" in Data sources) */
  restoreRun: (id: string) => void;
  setRunShoe: (id: string, shoeId: string | undefined) => void;
  /** Which Ritmo shoe a pair of Strava shoes is (asked once), or 'ignore'; past and future runs with it follow */
  answerGear: (gearId: string, choice: string) => void;
  renameRun: (id: string, name: string) => void;
  fixRunDistance: (run: Activity, distanceM: number) => void;
  resolveGap: (runId: string, index: number, addM?: number) => void;
  editSession: (sessionId: string, e: SessionEdit) => void;
  updateLog: (id: string, patch: Partial<LogEntry>) => void;
  saveStrength: (e: { date: string; minutes: number; rpe?: number; strength: StrengthLog }) => string;
  setStrengthPrefs: (patch: Partial<NonNullable<Profile['strength']>>) => void;
  saveHyrox: (h: HyroxSession) => void;
  setHyroxPrefs: (patch: Partial<HyroxPrefs>) => void;
  saveTemplate: (t: { id?: string; name: string; exercises: TemplateExercise[]; restBetweenSetsS?: number; restBetweenExercisesS?: number }) => string;
  /** The athlete's own exercises (update 5, U2): add or change one (returns its id), archive or bring back */
  scheduleTemplate: (templateId: string, date: string) => void;
  /** Move a scheduled workout to another day, or (no date) take it off */
  moveScheduled: (id: string, date: string | undefined) => void;
  saveCustomExercise: (c: Omit<CustomExercise, 'id' | 'createdAt'> & { id?: string }) => string;
  archiveCustomExercise: (id: string, archived: boolean) => void;
  deleteTemplate: (id: string) => void;
  duplicateTemplate: (id: string) => void;
  starTemplate: (id: string) => boolean;
  editStrength: (sessionId: string, patch: Partial<StrengthPlan> | null, summary: string) => void;
  resetSession: (sessionId: string) => void;
  fixRunTime: (run: Activity, seconds: number) => void;
  handleMissed: (sessionId: string, toDate?: string) => void;
  swap: (sessionId: string, kind: SwapKind) => void;
  applyCoachProposal: (messageId: string) => void;
  setAdjust: (kind: PlanAdjust['kind'] | null, days?: number) => void;
  /** Adds a log entry and returns its id. Cross-training and notes show a "saved" message with Undo. */
  addLog: (e: Omit<LogEntry, 'id' | 'at'>) => string;
  /** The entry just saved, for the "saved · Undo" message */
  logSaved?: { id: string; text: string };
  undoLog: () => void;
  dismissLogSaved: () => void;
  removeLog: (id: string) => void;
  reportIllness: (days: number) => void;
  clearIllness: () => void;
  analysisFor: (a: Activity) => Analysis;
  sendCoach: (text: string, useAi?: boolean, topic?: 'body') => Promise<void>;
  clearCoach: () => void;
  exportData: () => Promise<void>;
  deleteEverything: () => Promise<string | undefined>;
  disconnectSource: (k: SourceKind) => void;
  connectHealth: () => Promise<string | undefined>;
  syncHealthNow: (justConnected?: boolean) => Promise<void>;
  healthSyncing: boolean;
  /** Garmin Connect (behind the 'garmin' flag): open Garmin's consent page */
  connectGarmin: () => Promise<string | undefined>;
  /** Finish connecting after Garmin sends the runner back; returns an error message or undefined */
  completeGarminConnect: (code: string, state: string) => Promise<string | undefined>;
  syncGarminNow: () => Promise<void>;
  garminSyncing: boolean;
  /** Strava (behind the 'strava' flag): open Strava's consent page; finish after Strava sends the runner back */
  connectStrava: () => Promise<string | undefined>;
  completeStravaConnect: (code: string, state: string, scope: string) => Promise<string | undefined>;
  syncStravaNow: (askStrava?: boolean) => Promise<void>;
  stravaSyncing: boolean;
  signOut: () => Promise<void>;
  finishRecovery: () => void;
  /** Signed link to the person's own profile picture, if they have one */
  avatarSrc?: string;
  saveAvatar: (jpeg: Blob) => Promise<void>;
  /** Set when a plan could not be built as asked, with one-tap options */
  planProblem?: PlanProblem;
  applyPlanOption: (o: PlanProblem['options'][number]) => string | undefined;
  dismissPlanProblem: () => void;
  deleteAvatar: () => Promise<void>;
}

const AppCtx = createContext<Ctx | null>(null);

export function useApp() {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

const sampleBundle = (keep?: Partial<Profile>): AppData => {
  const s = generateSample();
  return { ...s, profile: { ...SAMPLE_PROFILE, ...pickPrefs(keep) }, mode: 'sample', coach: [], sources: [{ kind: 'sample', connected: true, lastSyncAt: new Date().toISOString(), activityCount: s.activities.length }] };
};
/** Combine account data with changes that only reached this device (e.g. the app closed before saving). */
function mergeDeviceChanges(cloud: AppData, device: CachedData): AppData {
  const out = { ...cloud };
  // Runs only on this device (not yet saved) are kept. Runs the account held before but no longer does were
  // deleted elsewhere, so they are not brought back.
  const inCloud = new Set([...cloud.activities, ...(cloud.removed ?? [])].map((a) => a.id));
  const knownInCloud = new Set(device.cloudIds ?? []);
  const deviceOnly = device.activities.filter((a) => !inCloud.has(a.id) && !knownInCloud.has(a.id));
  if (deviceOnly.length) out.activities = merge(cloud.activities, deviceOnly).activities;
  // Imported runs deleted on this device that never reached the account are kept as deleted
  const removedOnDevice = (device.removed ?? []).filter((a) => !inCloud.has(a.id) && !knownInCloud.has(a.id));
  if (removedOnDevice.length) out.removed = [...(cloud.removed ?? []), ...removedOnDevice];
  const fb = new Map(cloud.feedback.map((f) => [f.activityId, f]));
  for (const f of device.feedback) { const c = fb.get(f.activityId); if (!c || f.loggedAt > c.loggedAt) fb.set(f.activityId, f); }
  out.feedback = [...fb.values()];
  // Races: ones only on this device are kept; an edit made here to a race the account has not changed since is kept too
  const base = device.base;
  const baseRaces = new Map<string, Race>(base?.racesJson ? (JSON.parse(base.racesJson) as Race[]).map((r) => [r.id, r]) : []);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  out.races = [...cloud.races.map((c) => { const d = device.races.find((x) => x.id === c.id), b = baseRaces.get(c.id); return d && b && same(b, c) && !same(b, d) ? d : c; }),
    ...device.races.filter((r) => !cloud.races.some((x) => x.id === r.id))];
  out.coach = [...cloud.coach, ...device.coach.filter((m) => !cloud.coach.some((x) => x.id === m.id))].sort((a, b) => a.at.localeCompare(b.at));
  if (device.plan && (!cloud.plan || (device.plan.id === cloud.plan.id ? device.plan.changes.length > cloud.plan.changes.length : device.plan.createdAt > cloud.plan.createdAt))) out.plan = device.plan;
  // A plan edited here (a move, a swap) that the account has not changed since
  if (device.plan && cloud.plan && base?.planJson && same(JSON.parse(base.planJson), cloud.plan) && !same(JSON.parse(base.planJson), device.plan)) out.plan = device.plan;
  if (base?.profileJson) {
    // Profile changes made here that never reached the account (the app closed, or was offline) are kept, merged
    // with anything changed elsewhere since
    out.profile = merge3((JSON.parse(base.profileJson) as { profile?: Profile }).profile, device.profile, cloud.profile);
  } else if (!same(device.profile, cloud.profile) && device.profile.onboarded && !cloud.profile.onboarded) out.profile = device.profile;
  return out;
}

/** Other sports from files or a sync, as cross-training log entries. One already in the log (the same import, or
 *  the same sport starting in the same minute) is not added again. Effort starts at 4 (steady) and can be edited. */
export function crossToLog(list: CrossImport[], log: LogEntry[]): LogEntry[] {
  const have = new Set(log.filter((e) => e.kind === 'cross').flatMap((e) => [e.importId, e.startedAt ? `${e.startedAt.slice(0, 16)}|${e.sport}` : undefined]).filter(Boolean));
  const out: LogEntry[] = [];
  for (const c of list) {
    const k = `${c.startTime.slice(0, 16)}|${c.sport}`;
    if (have.has(c.importId) || have.has(k)) continue;
    have.add(c.importId); have.add(k);
    out.push({ id: uid(), kind: 'cross', date: runDay(c.startTime), at: new Date().toISOString(), sport: c.sport, minutes: Math.max(1, Math.round(c.durationS / 60)), durationS: c.durationS, distanceM: c.distanceM, avgHr: c.avgHr, startedAt: c.startTime, rpe: 4, importId: c.importId, text: c.name && !/^(activity|workout)$/i.test(c.name) ? c.name : undefined });
  }
  return out;
}

/** Settings that belong to the person, not to the data set */
const OPEN_TO_ALL = new Set(['run_tab', 'hub', 'share_cards', 'body', 'strava']);
const pickPrefs = (p?: Partial<Profile>): Partial<Profile> => (p ? { theme: p.theme, units: p.units, healthConsentAt: p.healthConsentAt, consents: p.consents, dateOfBirth: p.dateOfBirth, avatar: p.avatar, reminders: p.reminders } : {});

/** The training model (fitness, paces, load, readiness, the adapted plan) from the app's data. A plain function, so it
 *  can also be computed without certain runs (Strava runs are never part of what the AI coach is told). */
function computeDerived(data: AppData): Derived {
  const today = data.mode === 'sample' ? new Date(`${SAMPLE_TODAY}T09:00:00`) : new Date();
  const acts = forStats(data.activities);
  const hr = hrSetup(data.profile, acts, today);
  const zones = hrZones(hr);
  const fitness = estimateFitness(acts, hr, today, data.races);
  const stage = fitnessStage(acts, fitness, today);
  const paces = fitness && stage.paces ? trainingPaces(fitness.vdot) : undefined;
  const series = loadSeries(acts, hr, paces?.threshold[1], today, 400, data.profile.log, (a) => hiddenWork(a, paces));

  const monthPaces = new Map<string, TrainingPaces>();
  const pacesAt = (iso: string) => {
    const k = iso.slice(0, 7);
    let p = monthPaces.get(k);
    if (!p) {
      const end = new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0);
      const f = estimateFitness(acts, hr, end > today ? today : end, data.races);
      p = f ? trainingPaces(f.vdot) : paces ?? trainingPaces(40);
      monthPaces.set(k, p);
    }
    return p;
  };
  const recent = acts.filter((a) => daysBetween(new Date(a.startTime), today) <= 90).map((a) => a.movingS).sort((a, b) => a - b);
  const typicalMovingS = recent.length ? recent[Math.floor(recent.length / 2)] : 45 * 60;
  const typeCache = new Map<string, SessionType>();
  const typeOf = (a: Activity) => {
    let t = typeCache.get(a.id);
    if (!t) { t = a.isTimeTrial ? 'timetrial' : likelyRace(a, hr, data.races) ? 'race' : classify(a, pacesAt(a.startTime), a.streams ? zones : undefined, typicalMovingS).type; typeCache.set(a.id, t); }
    return t;
  };

  // Fast running hidden inside an easy run (update 6, D7.1): labelled, and a hard day for readiness
  const hiddenCache = new Map<string, HiddenWork | null>();
  const hiddenOf = (a: Activity) => {
    let h = hiddenCache.get(a.id);
    if (h === undefined) { h = ['easy', 'recovery'].includes(typeOf(a)) ? hiddenWork(a, pacesAt(a.startTime)) ?? null : null; hiddenCache.set(a.id, h); }
    return h ?? undefined;
  };

  const adapted = data.plan
    ? adaptPlan({ plan: data.plan, activities: acts, feedback: data.feedback, profile: data.profile, today, typeOf, paces: paces ?? trainingPaces(35) })
    : data.plan;
  // Body (flagged): pain check-ins change the coming days; red flags pause running until checked
  // Body is open to every runner too: its plan changes apply whether or not the account has the old flag
  const bodyOn = data.mode === 'real' && (OPEN_TO_ALL.has('body') || !!data.flags?.includes('body'));
  const bodied = adapted && bodyOn ? applyBody(adapted, data.profile.body, today) : adapted;
  // One session, one truth: steps always add up to the session's distance after every adaptation
  const plan = bodied ? fitPlan(bodied) : bodied;
  const planToStore = adapted && bodied ? { ...adapted, changes: bodied.changes } : adapted;
  const t = ymd(today);
  const todaySession = plan?.sessions.find((s) => s.date === t);
  const upcoming = data.races.filter((r) => r.date >= t).sort((a, b) => a.date.localeCompare(b.date));
  const aRace = upcoming.find((r) => r.priority === 'A') ?? upcoming[0];
  const nextRace = upcoming[0];
  // Heart-rate zones that make easy runs look hard (max HR set too low): one check for every screen
  const hrIssue = paces ? hrCheck(acts, hr, paces.easy[0], today) : undefined;
  // Readiness (brief 4A): worked out once here, so every screen shows the same score, word and sentence
  // The race the taper is for: the next A or B race in the coming week, before the main race further out (update 6)
  const taperRace = upcoming.find((r) => r.priority !== 'C' && daysBetween(today, parseYmd(r.date)) <= 7);
  const readinessToday = readinessScore({ now: today, series, activities: acts, feedback: data.feedback, profile: data.profile, typeOf, hidden: hiddenOf, zones, paces, todaySession, race: taperRace ?? aRace, simple: !stage.predictions, hrSuspect: !!hrIssue });
  // While an injury is looked after, readiness never says "Ready for hard" (update 4): capped at "Easy day"
  const injuredNow = data.mode === 'real' ? injuryMode(data.profile.body, today) : undefined;
  if (injuredNow && readinessToday.band === 'hard') Object.assign(readinessToday, { band: 'easy', word: 'Easy day', capped: 'injury', line: 'Easy day, capped by injury.', summary: `Your numbers are good, but your ${injuredNow} is still being looked after, so today stays easy. ${readinessToday.summary.replace(/\s*Nothing is holding you back\.?/, '')}`.trim(), swap: undefined });
  const readiness = asReadiness(readinessToday);
  const aRaceReadiness = aRace && fitness && stage.predictions ? raceReadiness(aRace, acts, fitness.vdot, today) : undefined;
  const tKey = ymd(today), wkKey = ymd(startOfWeek(today));
  const thisWeek = acts.filter((a) => { const d = runDay(a.startTime); return d >= wkKey && d <= tKey; });
  const due = (plan?.sessions ?? []).filter((x) => x.type !== 'rest' && x.date <= tKey);
  const athlete: AthleteState = {
    runCount: acts.length,
    totalM: acts.reduce((x, a) => x + a.distanceM, 0),
    weekM: thisWeek.reduce((x, a) => x + a.distanceM, 0),
    weekPlanM: weekDoneForPlan(acts, plan?.startDate, wkKey, tKey),
    weekRuns: thisWeek.length,
    lastRun: acts.length ? acts.reduce((m, a) => (a.startTime > m.startTime ? a : m)) : undefined,
    planDueSoFar: due.length,
    planDoneSoFar: due.filter((x) => x.status === 'done').length,
    planStart: plan?.startDate,
  };
  const groups = groupIndex(groupRuns(acts, new Set(data.profile.splitRuns ?? [])));
  const groupOf = (id: string) => groups.get(id);
  const niggleNow = bodyOn ? activeNiggle(data.profile.body, today) : undefined;
  const returning = bodyOn && (!!stepNow(data.profile.body) || !!data.profile.body?.care);
  const target = weekTarget(plan, data.plan, wkKey, ymd(addDays(startOfWeek(today), 6)), niggleNow ? areaLabel(niggleNow) : undefined, returning);
  // One label per run, everywhere: its own type, plus what it replaced when it was a swapped session
  // Every part of a session in parts belongs to the session it completed
  const sessionByRun = new Map((plan?.sessions ?? []).filter((s) => s.completedActivityId).flatMap((s) => (s.completedParts ?? [s.completedActivityId!]).map((id) => [id, s] as const)));
  const sessionOfRun = (id: string) => sessionByRun.get(id);
  const plannedOn = new Map((plan?.sessions ?? []).filter((s) => s.type !== 'rest').map((s) => [s.date, s]));
  const labelOf = (a: Activity) => {
    const s = sessionByRun.get(a.id);
    const hid = hiddenOf(a);
    const base = hid ? hiddenLabel(TYPE_LABEL[typeOf(a)], hid, data.profile.units ?? 'km') : TYPE_LABEL[typeOf(a)];
    if (s?.status === 'swapped') return `${base} · swapped from ${SESSION_SHORT[s.type] ?? s.title.toLowerCase()}`;
    // A run on a day whose planned session another run completed counts as extra ("Easy · extra")
    const day = plannedOn.get(runDay(a.startTime));
    if (!s && day?.completedActivityId) return `${base} · extra`;
    return base;
  };
  return { planToStore, hrIssue, readinessToday, today, hr, zones, fitness, paces, stage, series, readiness, plan, todaySession, typeOf, labelOf, hiddenOf, sessionOfRun, aRace, nextRace, aRaceReadiness, typicalMovingS, athlete, groupOf, weekTarget: target };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(!supabase);
  const [session, setSession] = useState<Session | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [data, setData] = useState<AppData>(emptyData);
  const [ready, setReady] = useState(false);
  // The account has loaded (not just the copy on this device): imports from Strava and Garmin wait for this
  const [cloudReady, setCloudReady] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [syncError, setSyncError] = useState<string>();
  const [legacyOffer, setLegacyOffer] = useState<{ runs: number; races: number }>();
  const [importState, setImportState] = useState<ImportState>({ running: false, done: 0, total: 0, label: '' });
  const [coachBusy, setCoachBusy] = useState(false);
  const [healthSyncing, setHealthSyncing] = useState(false);
  const [garminSyncing, setGarminSyncing] = useState(false);
  const [stravaSyncing, setStravaSyncing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [avatarSrc, setAvatarSrc] = useState<string>();
  const [planProblem, setPlanProblem] = useState<PlanProblem>();
  const userId = session?.user.id;
  const currentUid = useRef<string | undefined>(undefined);
  const cloudLoaded = useRef(false);
  const pushState = useRef(newPushState());
  const dataRef = useRef(data);
  dataRef.current = data;

  // ---- Auth ----
  // Weather for recent runs (MET Norway only has current weather): ask once per run while it is recent, as soon as
  // the run arrives (recorded, logged or synced), so it does not depend on the run page being opened in time.
  const weatherAsked = useRef(new Set<string>());
  useEffect(() => {
    if (data.mode !== 'real') return;
    const now = Date.now();
    for (const a of data.activities) {
      if (a.weather || a.weatherSkip || weatherAsked.current.has(a.id) || !inWeatherWindow(a, now)) continue;
      weatherAsked.current.add(a.id);
      requestWeather(a.id).then((w) => {
        if (!w) return;
        const patch = 'skip' in w ? { weatherSkip: w.skip } : { weather: w };
        setData((d) => ({ ...d, activities: d.activities.map((x) => (x.id === a.id ? { ...x, ...patch } : x)) }));
      });
    }
  }, [data.mode, data.activities]);
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data: d }) => { setSession(d.session); setAuthReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // ---- Load the signed-in user's data (device cache first, then the cloud) ----
  useEffect(() => {
    currentUid.current = userId;
    cloudLoaded.current = false;
    setCloudReady(false);
    pushState.current = newPushState();
    setLegacyOffer(undefined);
    setSyncError(undefined);
    setLoadError(undefined);
    if (!userId) { setData(emptyData()); setReady(false); return; }
    let cancelled = false;
    const stale = () => cancelled || currentUid.current !== userId;
    setReady(false);
    (async () => {
      const cached = await loadUserCache(userId);
      if (stale()) return;
      cacheBase.current = cached?.base;
      if (cached) { setData(cached); setReady(true); }
      try {
        const cloud = await pullFromCloud(cached);
        if (stale()) return;
        let next: AppData;
        if (cloud.found && cloud.data) {
          if (cloud.data.mode === 'sample') {
            next = { ...sampleBundle(cloud.data.profile), coach: cloud.data.coach ?? [] };
            // keep local-only sample edits (feedback, races) from this device
            if (cached?.mode === 'sample') next = { ...next, feedback: cached.feedback, races: cached.races, plan: cached.plan ?? next.plan };
          } else {
            next = { ...emptyData(), ...cloud.data } as AppData;
            // Changes made on this device that had not reached the account yet are kept, then saved
            if (cached?.mode === 'real') next = mergeDeviceChanges(next, cached);
          }
        } else {
          next = cached && cached.mode !== 'empty' ? cached : emptyData();
          const legacy = await loadLegacy();
          if (legacy && !stale()) setLegacyOffer({ runs: legacy.activities.length, races: legacy.races.length });
        }
        // Record what the account already holds, so anything only on this device is saved next
        markPulled(pushState.current, cloud.found && cloud.data ? ({ ...emptyData(), ...cloud.data } as AppData) : next);
        if (!cloud.found) pushState.current = newPushState();
        else pushState.current.profileAt = cloud.profileAt;
        cloudLoaded.current = true;
        setCloudReady(true);
        // Always a new object, so the save effect runs even when the device copy is reused unchanged
        // (e.g. the app closed before its first save reached the account).
        setData({ ...next });
        setReady(true);
      } catch (e) {
        if (stale()) return;
        if (cached) { setSyncError(`Showing data saved on this device. ${friendlyError(e)}`); setReady(true); }
        else setLoadError(friendlyError(e));
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, reloadKey]);

  /** What the device cache records about the account: which runs it holds, and the last state known to be saved there */
  const cacheBase = useRef<CacheBase | undefined>(undefined);
  const cacheArgs = (): [((a: Activity) => boolean) | undefined, CacheBase | undefined] => {
    const ps = pushState.current;
    if (!cloudLoaded.current) return [undefined, cacheBase.current];
    cacheBase.current = { profileJson: ps.profileJson, racesJson: ps.racesJson, planJson: ps.planJson };
    return [(a) => ps.activities.get(a.id) === actPrint(a), cacheBase.current];
  };

  // ---- Save: device cache immediately, cloud shortly after (only what changed) ----
  useEffect(() => {
    if (!userId || !ready) return;
    void saveUserCache(userId, data, ...cacheArgs());
  }, [data, userId, ready]);

  // ---- Fill in missing run summaries (best efforts etc.) on the server, from data already in the account ----
  const deriving = useRef(false);
  const derivedTried = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!userId || !ready || !cloudLoaded.current || data.mode !== 'real' || deriving.current || derivedTried.current === userId) return;
    if (!data.activities.some((a) => !a.streams && (a.derived?.v ?? 0) < DERIVED_VERSION)) return;
    deriving.current = true;
    derivedTried.current = userId; // once per session; the next visit continues where this one stopped
    const uidAtStart = userId;
    deriveMissing((updates) => {
      if (currentUid.current !== uidAtStart) return;
      const byId = new Map(updates.map((u) => [u.id, u.derived]));
      setData((d) => ({
        ...d,
        activities: d.activities.map((a) => {
          const dv = byId.get(a.id);
          if (!dv) return a;
          const next = { ...a, derived: dv };
          // The server saved only the summary: the run counts as saved only if it already was, so a change made on
          // this device in the meantime (a shoe, a name) is still sent
          if (pushState.current.activities.get(a.id) === actPrint(a)) pushState.current.activities.set(a.id, actPrint(next));
          return next;
        }),
      }));
    }).catch((e) => console.warn('Run summaries could not be completed yet', e)).finally(() => { deriving.current = false; });
  }, [userId, ready, data.mode, data.activities]);

  const pushTimer = useRef<number | undefined>(undefined);
  const retryTimer = useRef<number | undefined>(undefined);
  const retries = useRef(0);
  const pushing = useRef<Promise<void> | undefined>(undefined);
  /** The account's profile was changed elsewhere (another tab or device): merge it with this device's changes */
  const takeRemoteProfile = async (uidNow: string) => {
    const remote = await pullProfile();
    if (!remote || currentUid.current !== uidNow) return;
    const ps = pushState.current;
    const base = ps.profileJson ? (JSON.parse(ps.profileJson) as { profile?: Profile }).profile : undefined;
    ps.profileJson = JSON.stringify({ profile: remote.profile, mode: remote.mode, sources: remote.sources });
    ps.profileAt = remote.at;
    setData((d) => (d.mode !== remote.mode ? d : { ...d, profile: merge3(base, d.profile, remote.profile) }));
  };
  /** Save to the account. One save at a time; a failed save is tried again (with a growing wait, and as soon as
   *  the connection or the app comes back), so changes kept on the device always reach the account. */
  const pushNow = (uidNow: string): Promise<void> => {
    const run = async () => {
      if (currentUid.current !== uidNow) return;
      window.clearTimeout(retryTimer.current);
      try {
        try { await pushToCloud(uidNow, dataRef.current, pushState.current); }
        catch (e) {
          if (!(e instanceof ProfileConflict)) throw e;
          await takeRemoteProfile(uidNow); // the merged profile is saved by the next run of the save effect
        }
        retries.current = 0;
        setSyncError(undefined);
        void saveUserCache(uidNow, dataRef.current, ...cacheArgs());
      } catch (e) {
        if (currentUid.current !== uidNow) return;
        setSyncError(`Your latest changes are saved on this device but not yet in your account. Ritmo will keep trying. ${friendlyError(e)}`);
        retries.current += 1;
        retryTimer.current = window.setTimeout(() => void pushNow(uidNow), Math.min(60000, 3000 * 2 ** (retries.current - 1)));
      }
    };
    const p = (pushing.current ?? Promise.resolve()).then(run, run);
    pushing.current = p;
    return p;
  };
  useEffect(() => {
    if (!userId || !ready || !cloudLoaded.current) return;
    window.clearTimeout(pushTimer.current);
    pushTimer.current = window.setTimeout(() => void pushNow(userId), 1200);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, userId, ready]);
  useEffect(() => () => { window.clearTimeout(retryTimer.current); window.clearTimeout(pushTimer.current); retries.current = 0; }, [userId]);

  // Save straight away when the app is hidden or closed, rather than waiting for the timer. When it comes back
  // (or the connection does): finish a save that failed, and pick up profile changes made in another tab or device.
  const lastCheck = useRef(0);
  useEffect(() => {
    if (!userId) return;
    const flush = () => {
      if (!ready || !cloudLoaded.current || currentUid.current !== userId) return;
      window.clearTimeout(pushTimer.current);
      setClosing(true);
      void pushNow(userId).finally(() => setClosing(false));
    };
    const back = () => {
      if (!ready || currentUid.current !== userId) return;
      // The account could not be read when the app opened (offline): load it now, keeping what was changed here
      if (!cloudLoaded.current) { if (navigator.onLine !== false) setReloadKey((k) => k + 1); return; }
      if (retries.current) { void pushNow(userId); return; }
      if (Date.now() - lastCheck.current < 15000) return;
      lastCheck.current = Date.now();
      profileVersion().then((at) => { if (at && at !== pushState.current.profileAt && currentUid.current === userId) return (pushing.current ?? Promise.resolve()).then(() => (at !== pushState.current.profileAt ? takeRemoteProfile(userId) : undefined)); }).catch(() => {});
    };
    const onVis = () => { if (document.visibilityState === 'hidden') flush(); else back(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flush);
    window.addEventListener('online', back);
    window.addEventListener('focus', back);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', flush); window.removeEventListener('online', back); window.removeEventListener('focus', back); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, ready]);

  // The athlete's own exercises join the library before anything below is drawn
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useMemo(() => registerCustom(data.profile.strength?.customExercises), [data.profile.strength?.customExercises]);

  // ---- Derived training state ----
  // Recomputed only when these parts of the data change (not, for example, on every coach message)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const derived = useMemo<Derived>(() => computeDerived(data), [data.activities, data.profile, data.plan, data.feedback, data.races, data.mode, data.flags]);
  // Training paces change when the fitness estimate changes (a new race, time trial or hard effort). Never silently:
  // the change and its reason go into Plan changes (update 2, §1.5). The first time, the current paces are just noted.
  useEffect(() => {
    const p = derived.paces, f = derived.fitness, plan = data.plan;
    if (!p || !f || !plan || data.mode !== 'real' || !cloudLoaded.current) return;
    const shown = plan.pacesShown;
    const now = { easy: [Math.round(p.easy[0]), Math.round(p.easy[1])] as [number, number], threshold: [Math.round(p.threshold[0]), Math.round(p.threshold[1])] as [number, number], at: new Date().toISOString() };
    if (shown && Math.abs(shown.easy[0] - now.easy[0]) < 2 && Math.abs(shown.easy[1] - now.easy[1]) < 2 && Math.abs(shown.threshold[0] - now.threshold[0]) < 2) return;
    const U = data.profile.units;
    const range = (r: [number, number]) => `${fmtPace(r[0], U, false)}–${fmtPace(r[1], U)}`;
    // After a race (update 6, D5): the result is why the paces moved, so say it: "Paces updated from your 10K (33:05)."
    const t = ymd(new Date());
    const raced = data.races.filter((r) => r.date <= t && daysBetween(parseYmd(r.date), parseYmd(t)) <= 7).sort((a, b) => b.date.localeCompare(a.date))
      .map((r) => ({ r, run: raceRunFor(r, forStats(data.activities)) })).find((x) => x.run);
    const fromRace = raced ? `Paces updated from your ${raceWordOf(raced.r)} (${duration(raceResultS(raced.run!))}).` : undefined;
    setData((d) => {
      if (!d.plan) return d;
      const change = shown ? [{ id: `paces:${now.easy.join('-')}:${now.threshold.join('-')}`, at: now.at, reason: 'paces' as const,
        summary: `${fromRace ?? `Your paces were updated because your fitness estimate changed (now based on ${f.basedOn}).`} Easy ${range(shown.easy)} → ${range(now.easy)}; threshold ${range(shown.threshold)} → ${range(now.threshold)}.` }] : [];
      return { ...d, plan: { ...d.plan, pacesShown: now, changes: [...d.plan.changes, ...change.filter((c) => !d.plan!.changes.some((x) => x.id === c.id))] } };
    });
  }, [derived.paces?.easy[0], derived.paces?.easy[1], derived.paces?.threshold[0], data.plan?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the plan's change log once adaptations happen
  useEffect(() => {
    if (data.mode === 'sample' || !derived.plan || !data.plan) return;
    if (derived.plan.changes.length !== data.plan.changes.length) setData((d) => ({ ...d, plan: derived.planToStore ?? derived.plan }));
  }, [derived.plan, derived.planToStore, data.plan, data.mode]);

  const analysisCache = useRef(new Map<string, Analysis>());
  useEffect(() => { analysisCache.current.clear(); }, [derived, data.feedback]);
  const analysisFor = useCallback((a: Activity) => {
    const key = `${a.id}|${a.streams || a.laps ? 'detail' : 'summary'}`;
    const hit = analysisCache.current.get(key);
    if (hit) return hit;
    const planned = derived.plan?.sessions.find((s) => s.completedActivityId === a.id);
    const res = analyse({
      a, all: data.activities, paces: derived.paces ?? trainingPaces(40), zones: a.avgHr ? derived.zones : undefined,
      typicalMovingS: derived.typicalMovingS, planned, feedback: data.feedback.find((f) => f.activityId === a.id), hrSuspect: !!derived.hrIssue,
      pastFeedback: data.feedback.filter((f) => f.activityId !== a.id && daysBetween(new Date(f.loggedAt), new Date(a.startTime)) <= 30 && f.loggedAt < a.startTime),
      units: data.profile.units, typeOf: derived.typeOf,
    });
    analysisCache.current.set(key, res);
    return res;
  }, [derived, data.activities, data.feedback, data.profile.units]);

  // ---- Moving data from before accounts existed ----
  const acceptLegacy = async () => {
    const legacy = await loadLegacy();
    if (legacy) {
      setData((d) => {
        const base = d.mode === 'real' ? d : { ...emptyData(), mode: 'real' as const, profile: { ...legacy.profile, ...pickPrefs(d.profile), healthConsentAt: d.profile.healthConsentAt } };
        const m = merge(base.activities, legacy.activities);
        return {
          ...base, mode: 'real', activities: m.activities,
          races: [...base.races, ...legacy.races.filter((r) => !base.races.some((x) => x.id === r.id))],
          feedback: [...base.feedback, ...legacy.feedback.filter((f) => !base.feedback.some((x) => x.activityId === f.activityId))],
          plan: base.plan ?? legacy.plan,
          sources: [...base.sources.filter((s) => s.kind !== 'upload'), { kind: 'upload', connected: true, lastSyncAt: new Date().toISOString(), activityCount: m.activities.length }],
        };
      });
    }
    await clearLegacy();
    setLegacyOffer(undefined);
  };
  const dismissLegacy = async (discard: boolean) => {
    if (discard) await clearLegacy();
    setLegacyOffer(undefined);
  };

  // ---- Actions ----
  const loadSample = () => setData((d) => sampleBundle(d.profile));
  const startFresh = () => setData((d) => ({ ...emptyData(), mode: 'real', profile: { ...emptyData().profile, ...pickPrefs(d.profile) } }));

  const finishSetup = (plan?: Plan) => {
    setData((d) => {
      const bg = d.profile.background;
      const beginner = !!bg && (bg.level === 'new' || (bg.level === 'returning' && !d.activities.length));
      const profile: Profile = {
        ...d.profile, onboarded: true, setupCompletedAt: new Date().toISOString(), setupStep: 'done',
        experience: beginner ? 'new' : 'runner',
        starter: beginner ? { canRun10: !!bg?.canRun10, walksRegularly: bg?.walksRegularly ?? true, startedAt: plan?.startDate ?? ymd(new Date()) } : d.profile.starter,
      };
      const base = d.mode === 'sample' ? { ...emptyData(), mode: 'real' as const } : d;
      return { ...base, mode: 'real', profile, plan: plan ?? base.plan };
    });
    if (plan) void deleteOtherPlans(plan.id).catch(() => {});
  };

  const importFiles = async (files: File[]) => {
    setImportState({ running: true, done: 0, total: files.length, label: 'Reading files' });
    try {
      const parsed = await parseFiles(files, (done, total, label) => setImportState((s) => ({ ...s, done, total, label })));
      // Rides, swims, walks and gym sessions in the files become cross-training (never running distance)
      const newCross = crossToLog(parsed.cross, dataRef.current.profile.log ?? []);
      if (!parsed.activities.length) {
        if (newCross.length || parsed.cross.length) {
          setData((d) => ({ ...d, profile: { ...d.profile, log: [...(d.profile.log ?? []), ...crossToLog(parsed.cross, d.profile.log ?? [])] } }));
          setImportState({ running: false, done: 1, total: 1, label: 'Done', result: { found: 0, added: 0, replaced: 0, duplicates: 0, skipped: parsed.skipped, cross: newCross.length } });
          return;
        }
        setImportState({ running: false, done: 0, total: 0, label: '', error: parsed.skipped.length ? `No runs were found in ${parsed.skipped.length === 1 ? 'that file' : `those ${parsed.skipped.length} files`}. Check that they are FIT, GPX or TCX files, or a Garmin export ZIP.` : 'No files were chosen.', result: { found: 0, added: 0, replaced: 0, duplicates: 0, skipped: parsed.skipped } });
        return;
      }
      setData((d) => {
        const base = d.mode === 'sample' ? { ...emptyData(), mode: 'real' as const, profile: { ...emptyData().profile, ...pickPrefs(d.profile) } } : d;
        // A file chosen again for a run that was deleted brings that run back
        const m = mergeWithRemoved(base.activities, base.removed, parsed.activities, true);
        setImportState({ running: false, done: 1, total: 1, label: 'Done', result: { found: parsed.activities.length, added: m.added, replaced: m.replaced, duplicates: m.duplicates, skipped: parsed.skipped, cross: newCross.length || undefined } });
        const sources = base.sources.filter((s) => s.kind !== 'upload' && s.kind !== 'sample');
        sources.push({ kind: 'upload', connected: true, lastSyncAt: new Date().toISOString(), activityCount: m.activities.filter((a) => a.source === 'upload').length, lastError: parsed.skipped.some((x) => x.category === 'unreadable') ? `${parsed.skipped.filter((x) => x.category === 'unreadable').length} file(s) could not be read` : undefined });
        return { ...base, mode: 'real', activities: m.activities, removed: m.removed, sources, profile: { ...base.profile, log: [...(base.profile.log ?? []), ...crossToLog(parsed.cross, base.profile.log ?? [])] } };
      });
    } catch (e) {
      setImportState({ running: false, done: 0, total: 0, label: '', error: `The upload failed: ${friendlyError(e)}` });
    }
  };

  const logManualRun = (r: ManualRun): string => {
    const id = `manual-${uid()}`;
    const session = derived.plan?.sessions.find((s) => s.id === r.sessionId);
    const isToday = r.date === ymd(new Date());
    const start = r.time ? new Date(`${r.date}T${r.time}:00`) : isToday ? new Date(Date.now() - r.durationS * 1000) : new Date(`${r.date}T12:00:00`);
    const a: Activity = {
      id, source: 'manual', sourceIds: { manual: id }, startTime: start.toISOString(),
      // Named like watch imports: by time of day when there is no planned session ("Morning run")
      name: session && session.type !== 'rest' ? session.title : `${start.getHours() < 12 ? 'Morning' : start.getHours() < 17 ? 'Afternoon' : 'Evening'} run`, sport: 'run',
      distanceM: Math.round(r.distanceM), durationS: Math.round(r.durationS), movingS: Math.round(r.durationS),
      isTimeTrial: session?.type === 'timetrial' || undefined,
      avgHr: r.avgHr, plannedSessionId: session?.id, reps: r.reps?.length ? r.reps : undefined, media: r.media?.length ? r.media : undefined,
      detailScore: 0, importedAt: new Date().toISOString(),
    };
    a.detailScore = detailScore(a);
    // The same run already synced from the watch (same day, similar distance)? The answers go to that run instead
    // of adding a second copy that would count twice
    const kept = merge(dataRef.current.activities, [a]).mapped[id] ?? id;
    const fb: SessionFeedback = { activityId: kept, feel: r.feel, rpe: r.rpe, pain: r.pain, notes: r.notes, loggedAt: new Date().toISOString() };
    setData((d) => {
      const base = d.mode === 'empty' ? { ...d, mode: 'real' as const } : d;
      const m = merge(base.activities, [a]);
      const sources = base.sources.some((s) => s.kind === 'manual') ? base.sources.map((s) => (s.kind === 'manual' ? { ...s, lastSyncAt: new Date().toISOString(), activityCount: s.activityCount + 1 } : s)) : [...base.sources, { kind: 'manual' as SourceKind, connected: true, lastSyncAt: new Date().toISOString(), activityCount: 1 }];
      return { ...base, activities: m.activities, feedback: [...base.feedback.filter((x) => x.activityId !== kept || kept === id), fb], sources };
    });
    return kept;
  };

  const saveRecordedRun = (r: { startedAt: number; streams: StreamPoint[]; movingS: number; elapsedS: number; distanceM: number; laps: Lap[]; sessionId?: string; gaps?: Activity['gpsGaps'] }): string => {
    const id = `gps-${r.startedAt}`;
    const session = derived.plan?.sessions.find((s) => s.id === r.sessionId);
    const start = new Date(r.startedAt);
    const h = start.getHours();
    const part = h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
    let gain = 0;
    for (let i = 1; i < r.streams.length; i++) { const a = r.streams[i - 1].alt, b = r.streams[i].alt; if (a != null && b != null && b - a > 0.5) gain += b - a; }
    const a: Activity = {
      id, source: 'ritmo_gps', sourceIds: { ritmo_gps: id }, startTime: start.toISOString(),
      name: session && session.type !== 'rest' ? session.title : `${part} run`, sport: 'run',
      distanceM: Math.round(r.distanceM), durationS: Math.round(r.elapsedS), movingS: Math.round(r.movingS),
      elevGainM: r.streams.some((p) => p.alt != null) ? Math.round(gain) : undefined,
      streams: r.streams, laps: r.laps.length ? r.laps : undefined, plannedSessionId: session?.id,
      isTimeTrial: session?.type === 'timetrial' || undefined, detailScore: 0, importedAt: new Date().toISOString(),
      gpsGaps: r.gaps?.length ? r.gaps : undefined,
    };
    a.detailScore = detailScore(a);
    setData((d) => {
      const base = d.mode === 'empty' ? { ...d, mode: 'real' as const } : d;
      return { ...base, activities: merge(base.activities, [a]).activities };
    });
    return id;
  };

  const addBodyCheckin = (c: Omit<BodyCheckin, 'id' | 'at' | 'redFlags'>, report?: { running: RunBehaviour; seenPhysio?: boolean; editing?: boolean }): string[] => {
    const prev = data.profile.body ?? { checkins: [] };
    const flags = redFlags(c, prev.checkins);
    const entry: BodyCheckin = { ...c, id: uid(), at: new Date().toISOString(), redFlags: flags };
    const step = prev.rtrStep;
    // Return to run (older, stand-alone): a check-in at 2/10 or lower unlocks the next step; pain above that holds it
    const rtrStep = flags.length ? undefined : step ? (stepUnlocked(entry) ? Math.min(step + 1, 7) : step) : undefined;
    const t = ymd(new Date());
    // Merged into the body state as it is now (a care plan may have just been updated in the same tap)
    setData((d) => {
      const cur = d.profile.body ?? { checkins: [] };
      const same = cur.injury && cur.injury.area === c.area && cur.injury.side === c.side;
      // The first report of an injury (update 4): it becomes the injury Ritmo looks after, at the step the answers
      // allow. A red flag pauses running instead; a report of 0/10 starts nothing.
      let injury = cur.injury, injuryHistory = cur.injuryHistory;
      if (report?.editing && cur.injury) {
        // "Update details (wrong place or type?)": the place or type of the current injury is corrected. It stays
        // the same injury: no healed entry in the history, and the days, step and start date are kept.
        injury = correctDetails(cur.injury, { area: c.area, side: c.side, onset: c.onset, running: report.running, seenPhysio: report.seenPhysio });
      } else if (report && !flags.length && c.pain >= 1 && !same) {
        if (cur.injury) injuryHistory = [...(injuryHistory ?? []), heal(cur.injury, 'straight', new Date()).past];
        const st = startingStep({ pain: c.pain, running: report.running });
        injury = { id: entry.id, area: c.area, side: c.side, startedAt: t, onset: c.onset, running: report.running, seenPhysio: report.seenPhysio, days: [{ date: t, pain: c.pain }], step: st, stepSince: t };
      } else if (same && report) {
        // "Update details" on the same injury: the facts change, the step and the days stay
        injury = { ...cur.injury!, onset: c.onset, running: report.running, seenPhysio: report.seenPhysio ?? cur.injury!.seenPhysio };
      }
      return { ...d, profile: { ...d.profile, body: { ...cur, checkins: [...cur.checkins, entry], ...(flags.length ? { redFlagAt: entry.at } : {}), rtrStep: injury ? undefined : rtrStep && rtrStep > 6 ? undefined : rtrStep, injury, injuryHistory, ...(injury && injury !== cur.injury ? { easeBack: undefined } : {}) } } };
    });
    return flags;
  };
  const markSegment: Ctx['markSegment'] = (activityId, key, kind, part) => setData((d) => {
    const activities = d.activities.map((x) => {
      if (x.id !== activityId) return x;
      const next = { ...(x.segmentKinds ?? {}) };
      if (kind) next[key] = kind; else delete next[key];
      return { ...x, segmentKinds: Object.keys(next).length ? next : undefined };
    });
    // Tune the stride rule from the correction: a longer effort marked as a stride widens it (to 60 s and 300 m at
    // most); a stride of 30 s or more marked as an interval narrows it
    const rule = d.profile.strideRule ?? STRIDE_RULE;
    let strideRule = d.profile.strideRule;
    if (part && kind === 'stride' && (part.timeS > rule.maxS || part.distanceM > rule.maxM)) strideRule = { maxS: Math.min(60, Math.max(rule.maxS, Math.ceil(part.timeS / 5) * 5)), maxM: Math.min(300, Math.max(rule.maxM, Math.ceil(part.distanceM / 20) * 20)) };
    if (part && kind === 'run' && part.was === 'stride' && part.timeS >= 30) strideRule = { maxS: Math.max(20, Math.floor((part.timeS - 1) / 5) * 5), maxM: rule.maxM };
    return { ...d, activities, profile: strideRule === d.profile.strideRule ? d.profile : { ...d.profile, strideRule } };
  });
  const injuryCheckIn = (day: Omit<InjuryDay, 'date'>): { result?: CheckResult; flags: string[] } => {
    const cur = dataRef.current.profile.body;
    const inj = cur?.injury;
    if (!inj) return { flags: [] };
    const t = ymd(new Date());
    const c: Omit<BodyCheckin, 'id' | 'at' | 'redFlags'> = { area: inj.area, side: inj.side, pain: day.pain, when: day.run === 'high' ? ['worse-running'] : inj.running === 'eases' ? ['start-eases'] : ['after'], onset: inj.onset, trend: day.vs, signs: [] };
    const flags = redFlags(c, cur!.checkins);
    const entry: BodyCheckin = { ...c, id: uid(), at: new Date().toISOString(), redFlags: flags };
    const result = injuryCheck(inj, { ...day, date: t });
    setData((d) => { const b = d.profile.body ?? { checkins: [] }; return { ...d, profile: { ...d.profile, body: { ...b, checkins: [...b.checkins, entry], injury: result.injury, ...(flags.length ? { redFlagAt: entry.at } : {}) } } }; });
    return { result, flags };
  };
  const healInjury = (how: 'ease' | 'straight') => {
    const b = dataRef.current.profile.body;
    const inj: Injury | undefined = b?.injury ?? (() => {
      // An older niggle or stand-alone return to run, with no injury record: make one from what is known
      const n = activeNiggle(b, new Date());
      const first = n && [...(b?.checkins ?? [])].filter((x) => x.area === n.area && x.side === n.side).sort((x, y) => x.at.localeCompare(y.at))[0];
      return n ? { id: n.id, area: n.area, side: n.side, startedAt: (first ?? n).at.slice(0, 10), onset: n.onset, running: 'same' as const, days: (b?.checkins ?? []).filter((x) => x.area === n.area && x.side === n.side).map((x) => ({ date: x.at.slice(0, 10), pain: x.pain })), step: b?.rtrStep ?? 1, stepSince: n.at.slice(0, 10) } : undefined;
    })();
    const now = new Date();
    const h = inj ? heal(inj, how, now) : undefined;
    const summary = h?.change ?? `Marked healed on ${now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}. Your plan is rebuilt from today.`;
    setData((d) => {
      const cur = d.profile.body ?? { checkins: [] };
      // A last check-in at 0/10 closes the niggle, so no pain rule applies any more
      const closing: BodyCheckin[] = inj ? [{ id: uid(), at: now.toISOString(), area: inj.area, side: inj.side, pain: 0, when: [], onset: inj.onset, trend: 'better', signs: [], redFlags: [] }] : [];
      return { ...d, profile: { ...d.profile, body: { ...cur, checkins: [...cur.checkins, ...closing], injury: undefined, rtrStep: undefined, care: undefined, careful: undefined, undone: undefined, easeBack: h?.easeBack, injuryHistory: h ? [...(cur.injuryHistory ?? []).filter((x) => x.id !== h.past.id), h.past] : cur.injuryHistory } } };
    });
    // Rebuild from today; if a rebuild isn't possible (too little history), the change is still logged
    const r = rebuildMyPlan({ why: summary });
    if (!r.ok) setData((d) => (d.plan ? { ...d, plan: { ...d.plan, changes: [...d.plan.changes, { id: uid(), at: now.toISOString(), reason: 'pain' as const, summary }] } } : d));
  };
  const reopenInjury = (id: string, pain: number) => {
    const now = new Date();
    setData((d) => {
      const cur = d.profile.body ?? { checkins: [] };
      const past = (cur.injuryHistory ?? []).find((x) => x.id === id);
      if (!past) return d;
      const injury = reopen(past, pain, now);
      const entry: BodyCheckin = { id: uid(), at: now.toISOString(), area: past.area, side: past.side, pain, when: ['after'], onset: past.onset, trend: 'worse', signs: [], redFlags: [] };
      const summary = `${injuryLabel(past).charAt(0).toUpperCase()}${injuryLabel(past).slice(1)} is back (${pain}/10): return to run resumes at step ${injury.step} of 6, the last step you reached.`;
      return { ...d, profile: { ...d.profile, body: { ...cur, checkins: [...cur.checkins, entry], injury, easeBack: undefined, injuryHistory: (cur.injuryHistory ?? []).map((x) => (x.id === id ? { ...x, reopened: true } : x)) } }, plan: d.plan ? { ...d.plan, changes: [...d.plan.changes, { id: uid(), at: now.toISOString(), reason: 'pain' as const, summary }] } : d.plan };
    });
  };
  /** What Body answers may use: logged pain, recent load and plan changes (never shared on the Hub) */
  /** What the AI may be told is built without Strava runs (Strava's terms): the same model, computed without them. */
  const aiView = (): { d: Derived; acts: Activity[] } => {
    if (!data.activities.some(isStravaRun)) return { d: derived, acts: data.activities };
    const acts = data.activities.filter((a) => !isStravaRun(a));
    return { d: computeDerived({ ...data, activities: acts }), acts };
  };
  const bodyFacts = (forAi = false): string[] => {
    const b = data.profile.body;
    const { d: dv, acts } = forAi ? aiView() : { d: derived, acts: data.activities };
    const n = activeNiggle(b, dv.today);
    const last4 = acts.filter((a) => daysBetween(new Date(a.startTime), dv.today) < 28).reduce((x, a) => x + a.distanceM, 0) / 4000;
    return [
      n ? `Active niggle: ${areaLabel(n)}, pain ${n.pain}/10, ${n.when.map((w) => WHEN_LABEL[w].toLowerCase()).join(', ')}, started ${n.onset}, trend ${n.trend ?? 'unknown'}, first logged ${new Date((b!.checkins.find((c) => c.area === n.area && c.side === n.side) ?? n).at).toDateString()}.` : 'No active niggle logged.',
      `This week so far ${(dv.athlete.weekM / 1000).toFixed(1)} km; last 4 weeks average ${last4.toFixed(0)} km a week.`,
      ...(b?.rtrStep ? [`Return to run: step ${b.rtrStep} of 6.`] : []),
      ...(dv.plan?.changes.filter((c) => c.reason === 'pain').slice(-3).map((c) => `Plan change: ${c.summary}`) ?? []),
    ];
  };
  const updateBody = (patch: Partial<BodyState>) => setData((d) => ({ ...d, profile: { ...d.profile, body: { checkins: [], ...d.profile.body, ...patch } } }));

  /** "From my watch": link a run that is already imported to a planned session */
  const linkRunToSession = (activityId: string, sessionId: string) =>
    setData((d) => ({ ...d, activities: d.activities.map((a) => (a.id === activityId ? { ...a, plannedSessionId: sessionId } : a.plannedSessionId === sessionId ? { ...a, plannedSessionId: undefined } : a)) }));
  /** "I skipped it": the session stays in the plan as skipped (no catch-up) */
  const skipSession = (sessionId: string) =>
    setData((d) => (d.plan ? { ...d, plan: { ...d.plan, sessions: d.plan.sessions.map((s) => (s.id === sessionId ? { ...s, status: 'skipped' as const } : s)) } } : d));

  const updateProfile = (p: Partial<Profile>) => setData((d) => ({ ...d, profile: { ...d.profile, ...p } }));

  /** Builds a plan from the runner's settings. Returns the problem (and options) instead when it does not fit. */
  const makePlan = (d: AppData, race: Race | undefined, why?: string): { plan?: Plan; problem?: PlanProblem } => {
    const today = d.mode === 'sample' ? new Date(`${SAMPLE_TODAY}T09:00:00`) : new Date();
    const runs = forStats(d.activities);
    const hr = hrSetup(d.profile, runs, today);
    const f = estimateFitness(runs, hr, today, d.races);
    if (!f) return {};
    const recent = runs.filter((a) => { const x = daysBetween(new Date(a.startTime), today); return x >= 0 && x < 28; });
    const longest = runs.filter((a) => { const x = daysBetween(new Date(a.startTime), today); return x >= 0 && x < 42; }).reduce((m, a) => Math.max(m, a.distanceM), 0);
    const t0 = ymd(today);
    const otherRaces = d.races.filter((r) => r.id !== race?.id && r.date >= t0 && (!race || r.date < race.date));
    const res = generatePlan({ today, profile: d.profile, race, paces: trainingPaces(f.vdot), vdot: f.vdot, recentWeeklyKm: recent.reduce((x, a) => x + a.distanceM, 0) / 4000, longestRecentKm: longest / 1000, pacesFrom: f.basedOn, otherRaces });
    if (!res.ok) return { problem: res.problem };
    const plan = res.plan;
    if (res.warnings.length) plan.changes[0].summary += ` ${res.warnings.join(' ')}`;
    if (d.plan) {
      const past = d.plan.sessions.filter((s) => s.date < plan.startDate && s.date >= ymd(startOfWeek(parseYmd(plan.startDate))));
      plan.sessions = [...past, ...plan.sessions];
      // One entry per B or C race (update 6, D5), replacing the ones the plan before had
      plan.changes = [...d.plan.changes.filter((c) => c.reason !== 'race'), { ...plan.changes[0], id: uid(), summary: why ? `${why} ${plan.changes[0].summary}` : plan.changes[0].summary }, ...plan.changes.slice(1)];
    }
    return { plan };
  };
  const rebuild = (d: AppData, race: Race | undefined, why?: string): Plan | undefined => {
    const r = makePlan(d, race, why);
    if (r.problem) { setPlanProblem(r.problem); return d.plan; }
    return r.plan ?? d.plan;
  };

  const saveRace = (r: Race) => setData((d) => {
    const prev = d.races.find((x) => x.id === r.id);
    const races = prev ? d.races.map((x) => (x.id === r.id ? r : x)) : [...d.races, r];
    let plan = d.plan;
    if (d.plan?.raceId === r.id && prev && prev.date !== r.date) plan = rebuild({ ...d, races }, r, `${r.name} moved from ${prev.date} to ${r.date}, so the plan was rebuilt around the new date.`);
    return { ...d, races, plan };
  });
  /** Several races saved at once (update 6, D5), and the plan rebuilt around the main one with the others laid over
   *  it. `remove`: races taken out in the same step. */
  const saveRaces = (list: Race[], remove: string[] = []) => {
    setData((d) => {
      const ids = new Set(list.map((r) => r.id)), gone = new Set(remove);
      const races = [...d.races.filter((r) => !ids.has(r.id) && !gone.has(r.id)), ...list];
      const main = mainRace(races, ymd(new Date()));
      const names = list.map((r) => r.name).join(', ');
      const plan = d.plan || main ? rebuild({ ...d, races }, main, list.length ? `Races updated (${names}).` : 'Races updated.') : d.plan;
      return { ...d, races, plan };
    });
    if (dataRef.current.mode === 'real') for (const id of remove) deleteRaceInCloud(id).catch((e) => setSyncError(`The race was removed here but not from your account. ${friendlyError(e)}`));
  };
  /** What saving these races would do to the plan, without saving: how many coming sessions change, the entry for
   *  each race, and the reason when the plan cannot be built */
  const previewRaces = (list: Race[], remove: string[] = []): { changed: number; lines: string[]; problem?: string } | undefined => {
    const d = dataRef.current;
    const ids = new Set(list.map((r) => r.id)), gone = new Set(remove);
    const races = [...d.races.filter((r) => !ids.has(r.id) && !gone.has(r.id)), ...list];
    const t = ymd(new Date());
    const r = makePlan({ ...d, races }, mainRace(races, t));
    if (r.problem) return { changed: 0, lines: [], problem: r.problem.message };
    if (!r.plan) return undefined;
    const key = (x: PlannedSession) => `${x.type}|${Math.round(x.distanceM / 500)}|${x.title}`;
    const now = new Map((d.plan?.sessions ?? []).filter((x) => x.date >= t).map((x) => [x.date, key(x)]));
    const next = r.plan.sessions.filter((x) => x.date >= t);
    const changed = next.filter((x) => now.get(x.date) !== key(x)).length + [...now.keys()].filter((k) => !next.some((x) => x.date === k)).length;
    return { changed, lines: r.plan.changes.filter((c) => c.reason === 'race' && c.id.startsWith('race:')).slice(-races.length).map((c) => c.summary) };
  };
  const deleteRace = (id: string) => {
    setData((d) => ({ ...d, races: d.races.filter((r) => r.id !== id) }));
    if (dataRef.current.mode === 'real') deleteRaceInCloud(id).catch((e) => setSyncError(`The race was removed here but not from your account. ${friendlyError(e)}`));
  };

  const logFeedback = (f: SessionFeedback) => setData((d) => ({ ...d, feedback: [...d.feedback.filter((x) => x.activityId !== f.activityId), f] }));

  /** Returns a message when a plan cannot be built, so nothing fails silently. */
  const buildMyPlan = (): string | undefined => {
    const d = dataRef.current;
    if (d.profile.experience === 'new' && !derived.stage.predictions) {
      const st = d.profile.starter ?? { canRun10: false, walksRegularly: true, startedAt: ymd(new Date()) };
      const plan = buildStarterPlan({ today: new Date(), profile: d.profile, canRun10: st.canRun10, walksRegularly: st.walksRegularly });
      setData((x) => ({ ...x, plan }));
      void deleteOtherPlans(plan.id).catch(() => {});
      return undefined;
    }
    if (!derived.fitness) {
      return d.activities.length
        ? 'Ritmo needs a few runs with time and distance from the last four months to build a plan. Log a run or upload more recent files.'
        : 'Ritmo needs some running history to build a plan. Upload your files, log a run, or choose "I\'m new to running" for a starter plan.';
    }
    return finishBuild(d);
  };
  const aRaceOf = (d: AppData) => {
    const t = ymd(d.mode === 'sample' ? parseYmd(SAMPLE_TODAY) : new Date());
    return d.races.filter((r) => r.date >= t).sort((a, b) => (a.priority === b.priority ? a.date.localeCompare(b.date) : a.priority.localeCompare(b.priority)))[0];
  };
  /** "Save and rebuild my plan" when a plan exists: the past and (with "Next Monday") this week stay as they are,
   *  the old plan is kept 24 hours for "Restore previous plan", and the change is logged. On failure the old plan stays. */
  const rebuildMyPlan = (o: { from?: 'tomorrow'; why?: string } = {}): { ok: true } | { ok: false; message: string } => {
    const d = dataRef.current;
    if (!d.plan || (d.profile.experience === 'new' && !derived.stage.predictions)) {
      const m = buildMyPlan();
      return m ? { ok: false, message: m } : { ok: true };
    }
    if (!derived.fitness) return { ok: false, message: 'Ritmo needs a few runs with time and distance from the last four months to rebuild the plan. Your current plan is unchanged.' };
    try {
      const r = makePlan({ ...d, plan: undefined }, aRaceOf(d));
      if (r.problem) { setPlanProblem(r.problem); return { ok: false, message: 'Those settings do not fit safely yet. Your current plan is unchanged: choose one of the options below.' }; }
      if (!r.plan) return { ok: false, message: 'The plan could not be rebuilt. Your current plan is unchanged. Please try again.' };
      const today = d.mode === 'sample' ? new Date(`${SAMPLE_TODAY}T09:00:00`) : new Date();
      const plan = mergeRebuild({ old: d.plan, fresh: r.plan, today, activities: d.activities, startMode: o.from ?? d.profile.training?.startMode ?? 'today', why: o.why });
      setPlanProblem(undefined);
      setData((x) => ({ ...x, plan }));
      if (d.mode === 'real') void deleteOtherPlans(plan.id).catch(() => {});
      return { ok: true };
    } catch (e) {
      return { ok: false, message: `The plan could not be rebuilt: ${friendlyError(e)} Your current plan is unchanged.` };
    }
  };
  /** Undo a rebuild within 24 hours: the previous plan comes back as it was, and the undo is logged */
  const restorePreviousPlan = () => setData((d) => {
    if (!d.plan || !canRestore(d.plan)) return d;
    const prev = d.plan.previous!.plan;
    const plan: Plan = { ...prev, changes: [...prev.changes, { id: uid(), at: new Date().toISOString(), reason: 'rebuilt', summary: 'Restored the plan you had before the rebuild.' }] };
    if (d.mode === 'real') void deleteOtherPlans(plan.id).catch(() => {});
    return { ...d, plan };
  });
  const markRebuildSeen = () => setData((d) => (d.plan?.rebuild && !d.plan.rebuild.seen ? { ...d, plan: { ...d.plan, rebuild: { ...d.plan.rebuild, seen: true } } } : d));
  const finishBuild = (d: AppData): string | undefined => {
    const r = makePlan({ ...d, plan: undefined }, aRaceOf(d));
    if (r.problem) { setPlanProblem(r.problem); return undefined; }
    if (!r.plan) return 'The plan could not be built. Please try again.';
    const plan = r.plan;
    setPlanProblem(undefined);
    setData((x) => ({ ...x, plan, profile: { ...x.profile, experience: x.profile.experience ?? 'runner' } }));
    if (d.mode === 'real') void deleteOtherPlans(plan.id).catch(() => {});
    return undefined;
  };
  /** One tap on a "does not fit" option: save the change to the runner's settings, then build again. */
  const applyPlanOption = (o: PlanProblem['options'][number]) => {
    const d = dataRef.current;
    const profile: Profile = { ...d.profile, ...(o.daysAvailable ? { daysAvailable: o.daysAvailable } : {}), training: { ...d.profile.training, ...o.training } };
    setData((x) => ({ ...x, profile: { ...x.profile, ...(o.daysAvailable ? { daysAvailable: o.daysAvailable } : {}), training: { ...x.profile.training, ...o.training } } }));
    return finishBuild({ ...d, profile });
  };

  // Features tested with a few accounts first; those listed here are now open to every runner (with their own data).
  // Garmin stays behind its flag until Garmin approves the integration.
  const hasFlag = (f: string) => data.mode === 'real' && (OPEN_TO_ALL.has(f) || !!data.flags?.includes(f));
  const setRaceFlag = (ids: string[], race: boolean | null) => {
    const set = new Set(ids);
    setData((d) => ({ ...d, activities: d.activities.map((a) => (set.has(a.id) ? { ...a, isRace: race === true, notRace: race === false } : a)) }));
  };
  // A best effort the runner says is not real (a GPS jump), or is real after Ritmo left it out (update 6, D7.2)
  const setPbFlag = (id: string, m: number, real: boolean | null) => {
    const k = Math.round(m);
    const without = (l: number[] | undefined) => { const r = (l ?? []).filter((x) => x !== k); return r.length ? r : undefined; };
    setData((d) => ({ ...d, activities: d.activities.map((a) => (a.id !== id ? a : { ...a, noPb: real === false ? [...(without(a.noPb) ?? []), k] : without(a.noPb), okPb: real === true ? [...(without(a.okPb) ?? []), k] : without(a.okPb) })) }));
  };
  const mergeRuns = async (a: Activity, b: Activity) => {
    const { keep, dropId } = combineRuns(a, b);
    try { if (dataRef.current.mode === 'real') await deleteRunsInCloud([dropId]); } catch (e) { return friendlyError(e); }
    setData((d) => ({ ...d, activities: d.activities.filter((x) => x.id !== dropId).map((x) => (x.id === keep.id ? keep : x)),
      feedback: d.feedback.map((f) => (f.activityId === dropId ? { ...f, activityId: keep.id } : f)) }));
    return undefined;
  };
  // ---- Deleting runs (update 2, §8) ----
  // The run leaves every list, stat and the plan straight away. What cannot be undone (removing a hand-entered run
  // and any Hub post from the account) waits until Undo is no longer offered, or the app is closed.
  const pendingDelete = useRef<{ run: Activity; imported: boolean; sessions: PlannedSession[]; timer: number } | undefined>(undefined);
  const [undoableDelete, setUndoableDelete] = useState<Activity>();
  const commitPendingDelete = () => {
    const p = pendingDelete.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    pendingDelete.current = undefined;
    setUndoableDelete(undefined);
    if (!p.imported) setData((d) => ({ ...d, feedback: d.feedback.filter((f) => f.activityId !== p.run.id) }));
    const uidNow = currentUid.current;
    if (dataRef.current.mode !== 'real' || !uidNow) return;
    void (async () => {
      try {
        if (!p.imported) { await deleteRunsInCloud([p.run.id]); pushState.current.activities.delete(p.run.id); }
        await deleteRunExtrasInCloud(uidNow, p.run.id, !p.imported);
      } catch (e) {
        setSyncError(`The run is deleted on this device but not yet in your account. ${friendlyError(e)}`);
      }
    })();
  };
  const commitPendingDeleteRef = useRef(commitPendingDelete);
  commitPendingDeleteRef.current = commitPendingDelete;
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'hidden') commitPendingDeleteRef.current(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', onVis); commitPendingDeleteRef.current(); };
  }, [userId]);
  const deleteRun = (id: string) => {
    commitPendingDelete(); // one Undo at a time
    const run = dataRef.current.activities.find((a) => a.id === id);
    if (!run) return;
    const imported = dataRef.current.mode === 'real' && !['manual', 'sample', 'ritmo_gps'].includes(run.source);
    const t = ymd(new Date());
    const sessions = (dataRef.current.plan?.sessions ?? []).filter((x) => x.completedActivityId === id).map((x) => ({ ...x }));
    setData((d) => ({
      ...d,
      activities: d.activities.filter((a) => a.id !== id),
      removed: imported ? [...(d.removed ?? []).filter((a) => a.id !== id), { ...run, deletedAt: new Date().toISOString() }] : d.removed,
      // The day's session is no longer done by this run: the plan matches that day again (another run, or missed)
      plan: d.plan && sessions.length ? { ...d.plan, sessions: d.plan.sessions.map((x) => (x.completedActivityId === id ? { ...x, completedActivityId: undefined, swappedTo: undefined, status: x.date < t ? 'missed' : 'planned' } : x)) } : d.plan,
    }));
    pendingDelete.current = { run, imported, sessions, timer: window.setTimeout(() => commitPendingDeleteRef.current(), 10000) };
    setUndoableDelete(run);
  };
  const undoDelete = () => {
    const p = pendingDelete.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    pendingDelete.current = undefined;
    setUndoableDelete(undefined);
    const back = new Map(p.sessions.map((x) => [x.id, x]));
    setData((d) => ({
      ...d,
      activities: [...d.activities.filter((a) => a.id !== p.run.id), { ...p.run, deletedAt: undefined }].sort((a, b) => a.startTime.localeCompare(b.startTime)),
      removed: (d.removed ?? []).filter((a) => a.id !== p.run.id),
      plan: d.plan && back.size ? { ...d.plan, sessions: d.plan.sessions.map((x) => back.get(x.id) ?? x) } : d.plan,
    }));
  };
  const restoreRun = (id: string) => setData((d) => {
    const run = (d.removed ?? []).find((a) => a.id === id);
    if (!run) return d;
    return { ...d, removed: (d.removed ?? []).filter((a) => a.id !== id), activities: [...d.activities, { ...run, deletedAt: undefined }].sort((a, b) => a.startTime.localeCompare(b.startTime)) };
  });
  const patchRun = (id: string, patch: Partial<Activity>) => setData((d) => ({ ...d, activities: d.activities.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const setRunHidden = (id: string, hidden: boolean) => patchRun(id, { hidden: hidden || undefined });
  const setRunShoe = (id: string, shoeId: string | undefined) => patchRun(id, { shoeId });
  const answerGear = (gearId: string, choice: string) => updateProfile({ gearMap: { ...(dataRef.current.profile.gearMap ?? {}), [gearId]: choice } });
  // Runs logged with a pair of Strava shoes the runner matched count for that Ritmo shoe (unless they picked another)
  useEffect(() => {
    const map = data.profile.gearMap;
    if (!map || !data.activities.some((a) => a.gear && !a.shoeId && map[a.gear.id] && map[a.gear.id] !== 'ignore')) return;
    const shoes = new Set((data.profile.shoes ?? []).map((s) => s.id));
    setData((d) => ({ ...d, activities: d.activities.map((a) => {
      const to = a.gear && !a.shoeId ? map[a.gear.id] : undefined;
      return to && to !== 'ignore' && shoes.has(to) ? { ...a, shoeId: to } : a;
    }) }));
  }, [data.activities, data.profile.gearMap, data.profile.shoes]);
  const renameRun = (id: string, name: string) => { const n = name.trim().slice(0, 120); if (n) patchRun(id, { name: n }); };
  /** Correct a run's time (a mistyped manual entry, e.g. 75 seconds for 75 minutes). Only for runs without a GPS track. */
  const fixRunTime = (run: Activity, seconds: number) => patchRun(run.id, { movingS: seconds, durationS: Math.max(seconds, run.durationS === run.movingS ? seconds : run.durationS) });
  const fixRunDistance = (run: Activity, distanceM: number) => {
    const fixed = withDistance(run, distanceM);
    setData((d) => ({ ...d, activities: d.activities.map((x) => (x.id === run.id ? { ...x, ...fixed } : x)) }));
  };
  /** A GPS gap on a run recorded in Ritmo (update 3, §3): keep the run as is, or add the km run during the gap by
   *  hand (with the gap's time, so the pace stays honest) */
  const resolveGap = (runId: string, index: number, addM?: number) => setData((d) => ({ ...d, activities: d.activities.map((x) => {
    if (x.id !== runId || !x.gpsGaps?.[index]) return x;
    const g = x.gpsGaps[index];
    const gapS = Math.max(0, (new Date(g.to).getTime() - new Date(g.from).getTime()) / 1000);
    const gpsGaps = x.gpsGaps.map((y, i) => (i === index ? { ...y, resolved: addM ? 'added' as const : 'kept' as const, ...(addM ? { addedM: Math.round(addM) } : {}) } : y));
    return addM && addM > 0 ? { ...x, gpsGaps, distanceM: Math.round(x.distanceM + addM), movingS: Math.round(x.movingS + gapS) } : { ...x, gpsGaps };
  }) }));
  /** Change one session (update 3, §8): that day only, logged, with the plan's version kept for Reset to plan */
  const editSession = (sessionId: string, e: SessionEdit) => setData((d) => {
    if (!d.plan) return d;
    const s = d.plan.sessions.find((x) => x.id === sessionId);
    if (!s) return d;
    const { session, summary } = applyEdit(s, e, derived.paces ?? trainingPaces(40));
    return { ...d, plan: { ...d.plan, sessions: d.plan.sessions.map((x) => (x.id === sessionId ? session : x)), changes: [...d.plan.changes, { id: `edit:${sessionId}:${Date.now()}`, at: new Date().toISOString(), reason: 'edited', summary }] } };
  });
  const resetSession = (sessionId: string) => setData((d) => {
    if (!d.plan) return d;
    const s = d.plan.sessions.find((x) => x.id === sessionId);
    if (!s?.edited) return d;
    const back = resetEdit(s);
    return { ...d, plan: { ...d.plan, sessions: d.plan.sessions.map((x) => (x.id === sessionId ? back : x)), changes: [...d.plan.changes, { id: `edit-reset:${sessionId}:${Date.now()}`, at: new Date().toISOString(), reason: 'edited', summary: `${back.title} on ${new Date(`${back.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} is back to the plan.` }] } };
  });
  // Moves and swaps start from the plan as it is stored (adapted, with the body change log), never from the plan as
  // shown: injury and ease-back changes are a view on top, applied once when shown. Storing the shown plan would
  // apply them again on every edit (16 km became 11, then 8).
  const moveSession = (sessionId: string, toDate: string) => setData((d) => (d.plan ? { ...d, plan: movePlanSession(derived.planToStore ?? d.plan, sessionId, toDate) } : d));
  const swap = (sessionId: string, kind: SwapKind) => setData((d) => (d.plan ? { ...d, plan: swapSession(derived.planToStore ?? d.plan, sessionId, kind, derived.paces ?? trainingPaces(40)) } : d));
  const applyCoachProposal = (messageId: string) => setData((d) => {
    const m = d.coach.find((x) => x.id === messageId);
    const p = m?.proposal;
    if (!p || p.applied || !d.plan) return d;
    const base = derived.planToStore ?? d.plan;
    const plan = p.kind === 'move' && p.toDate ? movePlanSession(base, p.sessionId, p.toDate) : p.swap ? swapSession(base, p.sessionId, p.swap, derived.paces ?? trainingPaces(40)) : base;
    return { ...d, plan, coach: d.coach.map((x) => (x.id === messageId ? { ...x, proposal: { ...p, applied: true } } : x)) };
  });
  const setAdjust = (kind: PlanAdjust['kind'] | null, days = 3) => {
    // Back to normal: the flag goes, and the sessions it changed are as planned again
    if (!kind) { setData((d) => ({ ...d, profile: { ...d.profile, adjust: undefined }, plan: d.plan ? restoreAdjusted(d.plan, derived.today, 'adjust') : d.plan })); return; }
    const from = ymd(derived.today);
    updateProfile({ adjust: { kind, from, until: ymd(addDays(derived.today, days - 1)), at: new Date().toISOString() } });
  };
  const [logSaved, setLogSaved] = useState<{ id: string; text: string }>();
  const logSavedTimer = useRef<number | undefined>(undefined);
  const addLog = (e: Omit<LogEntry, 'id' | 'at'>): string => {
    const id = uid();
    setData((d) => ({ ...d, profile: { ...d.profile, log: [...(d.profile.log ?? []), { ...e, id, at: new Date().toISOString() }] } }));
    // Saving used to give no sign at all, so people thought it had not worked
    if (e.kind === 'cross' || e.kind === 'note') {
      const mins = e.minutes ?? (e.durationS ? Math.max(1, Math.round(e.durationS / 60)) : undefined);
      setLogSaved({ id, text: e.kind === 'note' ? 'Note saved' : `${e.sport ?? 'Cross-training'} saved${mins ? ` · ${mins} min` : ''}` });
      window.clearTimeout(logSavedTimer.current);
      logSavedTimer.current = window.setTimeout(() => setLogSaved(undefined), 8000);
    }
    return id;
  };
  const dismissLogSaved = () => { window.clearTimeout(logSavedTimer.current); setLogSaved(undefined); };
  const undoLog = () => { if (logSaved) setData((d) => ({ ...d, profile: { ...d.profile, log: (d.profile.log ?? []).filter((x) => x.id !== logSaved.id) } })); dismissLogSaved(); };
  const updateLog = (id: string, patch: Partial<LogEntry>) => setData((d) => ({ ...d, profile: { ...d.profile, log: (d.profile.log ?? []).map((x) => (x.id === id ? { ...x, ...patch, strength: patch.strength ?? x.strength, hyrox: patch.hyrox ?? x.hyrox } : x)) } }));
  /** A strength workout recorded in Ritmo or logged by hand (update 3, §5): saved with its sets, and the reps and load
   *  of each exercise remembered for next time. Returns the log entry's id. */
  const saveStrength = (e: { date: string; minutes: number; rpe?: number; strength: StrengthLog }): string => {
    const id = uid();
    setData((d) => {
      // Only the plan's own sessions move the plan (update 6, D7.4). A free workout or a saved workout of the same
      // exercises keeps its own "last time" and next target, used the next time one is started, and the plan's stay
      const planned = movesStrengthPlan(e.strength);
      const last = { ...((planned ? d.profile.strength?.last : d.profile.strength?.freeLast) ?? {}) };
      const progress = { ...((planned ? d.profile.strength?.progress : d.profile.strength?.freeProgress) ?? {}) };
      const at = new Date().toISOString();
      const unit = d.profile.strength?.units ?? 'kg';
      for (const x of e.strength.exercises) {
        // A session logged for an earlier day than the newest one of this exercise is history only: "last time" and
        // the next target stay those of the newest session
        if (newerLogged((d.profile.log ?? []).filter((l) => movesStrengthPlan(l.strength) === planned), x.id, e.date)) continue;
        const s0 = x.sets[x.sets.length - 1];
        if (s0) last[x.id] = { reps: s0.reps, load: s0.load, seconds: s0.seconds };
        // Session to session: double progression (update 4, task 4b). All sets at effort 7 or less: more reps up to
        // the top of the range, then more load; a hard session or missed sets: the same again.
        const ex = exById.get(x.id);
        if (s0 && x.planned && ex) {
          const t = doubleProgression(ex, x.sets, x.planned, e.rpe, unit);
          progress[x.id] = { reps: s0.reps, load: s0.load, seconds: s0.seconds, next: t.change === 'repeat' ? 'repeat' : 'up', at, target: { reps: t.reps, seconds: t.seconds, load: t.load, note: t.note } };
        } else if (s0 && x.planned) progress[x.id] = { reps: s0.reps, load: s0.load, seconds: s0.seconds, next: nextAfter(x.sets, x.planned, e.rpe), at };
      }
      const templates = e.strength.templateId ? (d.profile.strength?.templates ?? []).map((t) => (t.id === e.strength.templateId ? { ...t, lastUsedAt: at } : t)) : d.profile.strength?.templates;
      return { ...d, profile: { ...d.profile, strength: { ...d.profile.strength, ...(planned ? { last, progress } : { freeLast: last, freeProgress: progress }), templates }, log: [...(d.profile.log ?? []), { id, date: e.date, kind: 'strength', minutes: e.minutes, rpe: e.rpe, at: new Date().toISOString(), strength: e.strength }] } };
    });
    return id;
  };
  const saveCustomExercise = (c: Omit<CustomExercise, 'id' | 'createdAt'> & { id?: string }): string => {
    const id = c.id ?? `custom:${uid()}`;
    setData((d) => {
      const list = d.profile.strength?.customExercises ?? [];
      const was = list.find((x) => x.id === id);
      const next: CustomExercise = { ...c, id, name: c.name.trim(), createdAt: was?.createdAt ?? new Date().toISOString() };
      return { ...d, profile: { ...d.profile, strength: { ...(d.profile.strength ?? {}), customExercises: was ? list.map((x) => (x.id === id ? next : x)) : [...list, next] } } };
    });
    return id;
  };
  // Never deleted: sessions already logged with it keep its name
  const archiveCustomExercise = (id: string, archived: boolean) => setData((d) => ({ ...d, profile: { ...d.profile, strength: { ...(d.profile.strength ?? {}), customExercises: (d.profile.strength?.customExercises ?? []).map((x) => (x.id === id ? { ...x, archived: archived || undefined } : x)) } } }));
  /** Saved workouts (update 4, task 4): kept with the runner's strength settings. Save (new or changed), delete,
   *  duplicate, and star up to 2 as favourites. */
  const saveTemplate = (t: { id?: string; name: string; exercises: TemplateExercise[]; restBetweenSetsS?: number; restBetweenExercisesS?: number }): string => {
    const id = t.id ?? uid();
    setData((d) => {
      const list = d.profile.strength?.templates ?? [];
      const others = list.filter((x) => x.id !== id);
      const was = list.find((x) => x.id === id);
      const name = t.name.trim() ? freeName(others, t.name.trim()) : nextSessionName(others);
      const next: StrengthTemplate = { id, name, exercises: t.exercises, favourite: was?.favourite ?? false, createdAt: was?.createdAt ?? new Date().toISOString(), lastUsedAt: was?.lastUsedAt,
        // The workout's rests: as given, else as they were (a rename or an exercise edit keeps them)
        restBetweenSetsS: 'restBetweenSetsS' in t ? t.restBetweenSetsS : was?.restBetweenSetsS, restBetweenExercisesS: 'restBetweenExercisesS' in t ? t.restBetweenExercisesS : was?.restBetweenExercisesS };
      return { ...d, profile: { ...d.profile, strength: { ...d.profile.strength, templates: was ? list.map((x) => (x.id === id ? next : x)) : [...list, next] } } };
    });
    return id;
  };
  const deleteTemplate = (id: string) => setData((d) => ({ ...d, profile: { ...d.profile, strength: { ...d.profile.strength, templates: (d.profile.strength?.templates ?? []).filter((x) => x.id !== id), scheduled: (d.profile.strength?.scheduled ?? []).filter((x) => x.templateId !== id) } } }));
  /** Put a saved workout on a day (the same workout once per day), move it, or take it off */
  const scheduleTemplate = (templateId: string, date: string) => setData((d) => {
    const list = d.profile.strength?.scheduled ?? [];
    if (list.some((x) => x.templateId === templateId && x.date === date)) return d;
    return { ...d, profile: { ...d.profile, strength: { ...(d.profile.strength ?? {}), scheduled: [...list, { id: uid(), templateId, date }] } } };
  });
  const moveScheduled = (id: string, date: string | undefined) => setData((d) => ({ ...d, profile: { ...d.profile, strength: { ...(d.profile.strength ?? {}), scheduled: (d.profile.strength?.scheduled ?? []).flatMap((x) => (x.id !== id ? [x] : date ? [{ ...x, date }] : [])) } } }));
  const duplicateTemplate = (id: string) => setData((d) => {
    const list = d.profile.strength?.templates ?? [];
    const t = list.find((x) => x.id === id);
    if (!t) return d;
    return { ...d, profile: { ...d.profile, strength: { ...d.profile.strength, templates: [...list, { ...t, id: uid(), name: freeName(list, `${t.name} copy`), favourite: false, createdAt: new Date().toISOString(), lastUsedAt: undefined }] } } };
  });
  /** Star or unstar a saved workout. False when 2 are starred already. */
  const starTemplate = (id: string): boolean => {
    const r = toggleFavourite(data.profile.strength?.templates ?? [], id);
    if (!r.full) setData((d) => ({ ...d, profile: { ...d.profile, strength: { ...d.profile.strength, templates: toggleFavourite(d.profile.strength?.templates ?? [], id).list } } }));
    return !r.full;
  };
  /** A HYROX session (update 4, task 5): kept in the log with its segments, so it counts in load and streaks */
  const saveHyrox = (h: HyroxSession) => setData((d) => {
    const log = (d.profile.log ?? []).filter((e) => !(e.kind === 'hyrox' && e.hyrox?.id === h.id));
    const templates = h.templateId ? (d.profile.hyrox?.templates ?? []).map((t) => (t.id === h.templateId ? { ...t, lastUsedAt: new Date().toISOString() } : t)) : d.profile.hyrox?.templates;
    return { ...d, profile: { ...d.profile, hyrox: { ...d.profile.hyrox, templates }, log: [...log, { id: h.id, date: ymd(new Date(h.startedAt)), kind: 'hyrox', minutes: sessionMinutes(h), rpe: h.rpe, text: h.notes, at: new Date().toISOString(), hyrox: h }] } };
  });
  const setHyroxPrefs = (patch: Partial<HyroxPrefs>) => setData((d) => ({ ...d, profile: { ...d.profile, hyrox: { ...d.profile.hyrox, ...patch } } }));
  const setStrengthPrefs = (patch: Partial<NonNullable<Profile['strength']>>) => setData((d) => ({ ...d, profile: { ...d.profile, strength: { ...d.profile.strength, ...patch } } }));
  /** Change one day's strength session (update 3, §8): its own exercise list, or another routine. Logged. */
  const editStrength = (sessionId: string, patch: Partial<StrengthPlan> | null, summary: string) => setData((d) => {
    if (!d.plan) return d;
    const sessions = d.plan.sessions.map((x) => (x.id !== sessionId || !x.strengthPlan ? x : patch === null ? { ...x, strengthPlan: undefined, strength: undefined } : { ...x, strengthPlan: { ...x.strengthPlan, ...patch } }));
    return { ...d, plan: { ...d.plan, sessions, changes: [...d.plan.changes, { id: `strength:${sessionId}:${Date.now()}`, at: new Date().toISOString(), reason: 'edited', summary }] } };
  });
  const removeLog = (id: string) => {
    // Its Hub post goes with it (a deleted session should not stay up for followers)
    const e = (dataRef.current.profile.log ?? []).find((x) => x.id === id);
    const postId = e?.postId ?? e?.strength?.postId ?? e?.hyrox?.postId;
    if (postId) void hubDeletePost(postId).catch(() => {});
    setData((d) => ({ ...d, profile: { ...d.profile, log: (d.profile.log ?? []).filter((x) => x.id !== id) } }));
  };
  /** A missed key session: move it to a safe day this week, or let it go */
  const handleMissed = (sessionId: string, toDate?: string) => setData((d) => {
    if (!d.plan) return d;
    const base = derived.planToStore ?? d.plan;
    const from = base.sessions.find((x) => x.id === sessionId)?.date;
    let moved = toDate ? movePlanSession(base, sessionId, toDate) : base;
    // The session it changes places with lands on the missed day, which is in the past and can no longer be run:
    // it is let go (skipped), so it is not shown as another missed session to deal with
    const t0 = ymd(derived.today);
    const gone = toDate && from && from < t0 ? moved.sessions.find((x) => x.id !== sessionId && x.date === from && x.type !== 'rest') : undefined;
    if (gone) moved = { ...moved, sessions: moved.sessions.map((x) => (x.id === gone.id ? { ...x, status: 'skipped' as const } : x)), changes: moved.changes.filter((c) => c.id !== `missed:${sessionId}`) };
    const out = dropMissed(moved, sessionId, toDate ? from : undefined);
    if (gone) out.changes[out.changes.length - 1].summary += ` ${gone.title} gives way: it is not added anywhere else, so this week has one run fewer.`;
    return { ...d, plan: out };
  });

  const reportIllness = (days: number) => updateProfile({ illnessUntil: ymd(addDays(derived.today, days - 1)) });
  const clearIllness = () => setData((d) => ({ ...d, profile: { ...d.profile, illnessUntil: undefined }, plan: d.plan ? restoreAdjusted(d.plan, derived.today, 'illness') : d.plan }));

  const derivedState = derived;
  const sendCoach = async (text: string, useAi?: boolean, topic?: 'body') => {
    const mode = data.mode === 'sample' ? 'sample' as const : 'real' as const;
    const msg: CoachMessage = { id: uid(), role: 'runner', text, at: new Date().toISOString(), mode, topic };
    setData((d) => ({ ...d, coach: [...d.coach, msg] }));
    if (topic === 'body') {
      // Red flags are rules, checked before any AI sees the message
      const flags = textRedFlags(text);
      setCoachBusy(true);
      try {
        const reply = flags.length
          ? { text: `Please stop running and get checked by a doctor or physio before you run again. You mentioned: ${flags.join('; ').toLowerCase()}.${flags.some((f) => /chest|dizz|faint/i.test(f)) ? ' If this is happening now, call your local emergency number.' : ''}`, facts: [] as string[], source: 'local' as const, fallback: undefined }
          : await (async () => {
            const ai = (useAi ?? !!dataRef.current.profile.consents?.aiCoach?.granted) && data.profile.body?.aiChat !== false;
            return askBody(text, bodyFacts(ai), data.coach.filter((m) => m.topic === 'body').map((m) => ({ role: m.role, text: m.text })), ai);
          })();
        if (flags.length) updateBody({ redFlagAt: new Date().toISOString() });
        setData((d) => ({ ...d, coach: [...d.coach, { id: uid(), role: 'coach', text: `${reply.text}\n\n${DISCLAIMER}`, at: new Date().toISOString(), facts: reply.facts, mode, topic, source: reply.source, fallback: reply.fallback }] }));
      } finally { setCoachBusy(false); }
      return;
    }
    setCoachBusy(true);
    try {
      const aiOn = useAi ?? !!dataRef.current.profile.consents?.aiCoach?.granted;
      // With the AI on, everything it is told comes from runs that did not come from Strava
      const { d: derived, acts: coachActs } = aiOn ? aiView() : { d: derivedState, acts: data.activities };
      const lastAnalysis = (a: Activity) => (derived === derivedState ? analysisFor(a) : analyse({
        a, all: coachActs, paces: derived.paces ?? trainingPaces(40), zones: a.avgHr ? derived.zones : undefined, typicalMovingS: derived.typicalMovingS, hrSuspect: !!derived.hrIssue,
        planned: derived.plan?.sessions.find((s) => s.completedActivityId === a.id), feedback: data.feedback.find((f) => f.activityId === a.id),
        pastFeedback: data.feedback.filter((f) => f.activityId !== a.id && daysBetween(new Date(f.loggedAt), new Date(a.startTime)) <= 30 && f.loggedAt < a.startTime),
        units: data.profile.units, typeOf: derived.typeOf,
      }));
      // The plan, today's session, this week's target and the niggle are always what Training shows (one truth).
      // Only readiness and this week's distance, which include Strava runs, are left out for the AI.
      const main = derivedState;
      const stravaHidden = aiOn && derived !== derivedState;
      const t = ymd(main.today);
      const wk = ymd(startOfWeek(main.today));
      const weekEnd = ymd(addDays(startOfWeek(main.today), 6));
      const last = derived.athlete.lastRun;
      const weekSessions = (main.plan?.sessions ?? []).filter((s) => s.date >= wk && s.date <= weekEnd && s.type !== 'rest');
      const bodyOn = data.mode === 'real';
      const n = bodyOn ? activeNiggle(data.profile.body, main.today) : undefined;
      const niggle = n ? { label: areaLabel(n), pain: n.pain, rule: painRule(n, data.profile.body?.careful === n.id).short } : undefined;
      const r = main.readinessToday;
      const basedOn = [
        niggle ? `${niggle.label} ${niggle.pain}/10` : 'no niggle logged',
        r.score != null && !r.unavailable ? `readiness ${Math.round(r.score)}${stravaHidden ? ' (shown here, not sent to the AI)' : ''}` : 'readiness not available',
        `this week's target ${plannedNum(main.weekTarget.m, data.profile.units)} ${data.profile.units}`,
      ];
      const ctx: CoachContext = {
        today: main.today, profile: data.profile, units: data.profile.units, readiness: main.readiness, stage: derived.stage,
        todaySession: main.todaySession, nextSessions: (main.plan?.sessions ?? []).filter((s) => s.date > t && s.type !== 'rest').slice(0, 3),
        race: derived.aRace, raceReadiness: derived.aRaceReadiness, fitness: derived.stage.predictions ? derived.fitness : undefined, paces: derived.paces,
        weekDoneM: stravaHidden ? 0 : main.athlete.weekPlanM,
        weekPlannedM: main.weekTarget.m,
        weekSessionsDone: weekSessions.filter((s) => s.status === 'done').length,
        weekSessionsPlanned: weekSessions.length,
        // Only sessions dated today or earlier count: a plan that starts next week is not "0 of 25 done"
        planSessionsDone: main.athlete.planDoneSoFar,
        planSessionsTotal: main.athlete.planDueSoFar,
        planStart: main.athlete.planStart,
        runCount: derived.athlete.runCount,
        last: last ? { activity: last, analysis: lastAnalysis(last) } : undefined,
        hasData: coachActs.length > 0 || !!main.plan,
        weekAhead: (main.plan?.sessions ?? []).filter((s) => s.date >= wk && s.date <= ymd(addDays(main.today, 7))),
        weekTargetKm: main.weekTarget.m ? plannedNum(main.weekTarget.m, 'km') : undefined,
        maxEasyMin: data.profile.training?.maxEasyMin ?? 90,
        niggle, stravaHidden,
      };
      const reply = await ask(text, ctx, data.coach.filter((m) => (m.mode ?? 'real') === mode && m.topic !== 'body').map((m) => ({ role: m.role, text: m.text })), aiOn);
      setData((d) => ({ ...d, coach: [...d.coach, { id: uid(), role: 'coach', text: reply.text, at: new Date().toISOString(), facts: reply.facts, basedOn, mode, proposal: reply.proposal, source: reply.source, fallback: reply.fallback }] }));
    } catch {
      setData((d) => ({ ...d, coach: [...d.coach, { id: uid(), role: 'coach', text: 'Sorry, I could not answer that just now. Please try again in a moment.', at: new Date().toISOString(), mode }] }));
    } finally {
      setCoachBusy(false);
    }
  };
  const clearCoach = () => {
    setData((d) => ({ ...d, coach: [] }));
    pushState.current.coach.clear();
    clearCoachInCloud().catch((e) => setSyncError(`The chat was cleared here but not in your account. ${friendlyError(e)}`));
  };

  const exportData = async () => {
    const picture = data.profile.avatar ? await avatarDataUrl(data.profile.avatar.path) : undefined;
    // Photos of the runner's shoes are in the same private folder as the profile picture
    const shoePhotos = Object.fromEntries(await Promise.all((data.profile.shoes ?? []).filter((x) => x.photo).map(async (x) => [x.id, await avatarDataUrl(x.photo!)] as const)));
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), app: 'Ritmo', account: { email: session?.user.email, createdAt: session?.user.created_at }, profilePicture: picture, shoePhotos, ...data }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ritmo-export-${ymd(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  /** Deletes the account and all cloud data, then clears this device. */
  const deleteEverything = async (): Promise<string | undefined> => {
    try {
      await deleteAccount();
    } catch (e) {
      return `Your account could not be deleted: ${friendlyError(e)} Nothing has been removed.`;
    }
    const uid = userId;
    await logOut();
    if (uid) await clearUserCache(uid);
    return undefined;
  };

  const disconnectSource = (k: SourceKind) => {
    // Garmin: also tell Garmin to stop sending data and remove the stored tokens (runs already saved stay)
    if (k === 'garmin') void disconnectGarmin().catch(() => undefined);
    // Strava: revoke Ritmo's access at Strava and remove the stored tokens (runs already saved stay)
    if (k === 'strava') void disconnectStrava().catch(() => undefined);
    setData((d) => ({ ...d, sources: d.sources.map((s) => (s.kind === k ? { ...s, connected: false } : s)) }));
  };

  // ---- Garmin Connect (behind the 'garmin' flag) ----
  // Garmin pushes each new run to our webhook; here the app collects them and merges them like any other source.
  const syncGarminNow = async () => {
    if (dataRef.current.mode !== 'real' || !dataRef.current.flags?.includes('garmin')) return;
    // Only once the account has loaded: otherwise loading it would replace the runs added here
    if (!cloudLoaded.current || !userId) return;
    setGarminSyncing(true);
    try {
      const { runs, clear } = await pullGarminInbox();
      // Saved to the account before the inbox is cleared, so a run can never be lost in between
      // Runs the runner deleted are matched too, so they stay deleted
      if (runs.length) { const m = mergeWithRemoved(dataRef.current.activities, dataRef.current.removed, runs); await pushActivities(userId, [...m.activities, ...m.removed], pushState.current); }
      setData((d) => {
        const m = runs.length ? mergeWithRemoved(d.activities, d.removed, runs) : { activities: d.activities, removed: d.removed ?? [] };
        const sources = d.sources.filter((x) => x.kind !== 'garmin');
        sources.push({ kind: 'garmin', connected: true, lastSyncAt: new Date().toISOString(), activityCount: m.activities.filter((a) => a.sourceIds.garmin).length });
        return { ...d, activities: m.activities, removed: m.removed, sources };
      });
      // Cleared only after the runs are saved in the account
      await clear();
    } catch (e) {
      setData((d) => ({ ...d, sources: d.sources.map((x) => (x.kind === 'garmin' ? { ...x, lastError: `Garmin sync failed: ${friendlyError(e)}` } : x)) }));
    } finally {
      setGarminSyncing(false);
    }
  };
  const connectGarmin = async () => {
    try { await startGarminConnect(); return undefined; } catch (e) { return friendlyError(e); }
  };
  const completeGarminConnect = async (code: string, state: string) => {
    try {
      await finishGarminConnect(code, state);
      setData((d) => ({ ...d, sources: [...d.sources.filter((x) => x.kind !== 'garmin'), { kind: 'garmin', connected: true, activityCount: d.activities.filter((a) => a.sourceIds.garmin).length }] }));
      void syncGarminNowRef.current();
      return undefined;
    } catch (e) {
      return friendlyError(e);
    }
  };
  const syncGarminNowRef = useRef(syncGarminNow);
  syncGarminNowRef.current = syncGarminNow;
  const garminFlag = data.mode === 'real' && !!data.flags?.includes('garmin');
  useEffect(() => {
    if (!ready || !cloudReady || !garminFlag) return;
    let live = true;
    const run = () => { garminConnected().then((on) => { if (live && on) void syncGarminNowRef.current(); }); };
    run();
    // New runs are picked up whenever the runner comes back to the app
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [ready, cloudReady, garminFlag]);

  // ---- Strava (behind the 'strava' flag) ----
  // The webhook and the first 30-day backfill fill strava_inbox; here the app turns those into runs. A run deleted on
  // Strava is removed here too (Strava's terms), unless the runner has the same run from another source.
  const syncStravaNow = async (askStrava = false) => {
    // Strava is open to every runner (OPEN_TO_ALL), not only accounts with the old flag
    if (dataRef.current.mode !== 'real' || !(OPEN_TO_ALL.has('strava') || dataRef.current.flags?.includes('strava'))) return;
    // Only once the account has loaded: otherwise loading it would replace the runs added here (this lost runs)
    if (!cloudLoaded.current || !userId) return;
    setStravaSyncing(true);
    try {
      // "Sync now", or the last check was over an hour ago: ask Strava directly as well, in case a push was lost
      const last = dataRef.current.sources.find((x) => x.kind === 'strava')?.lastSyncAt;
      if (askStrava || !last || Date.now() - new Date(last).getTime() > 3600e3) {
        try { await requestStravaSync(); } catch (e) { if (askStrava) throw e; }
      }
      const { runs, cross, deleted, clear } = await pullStravaInbox();
      // Saved to the account before the inbox is cleared, so a run can never be lost in between
      // Runs the runner deleted in Ritmo are matched too, so a sync never brings them back
      if (runs.length) { const m = mergeWithRemoved(dataRef.current.activities, dataRef.current.removed, runs); await pushActivities(userId, [...m.activities, ...m.removed], pushState.current); }
      const gone = new Set(deleted);
      const dropIds = [...dataRef.current.activities, ...(dataRef.current.removed ?? [])].filter((a) => isStravaRun(a) && a.sourceIds.strava && gone.has(a.sourceIds.strava)).map((a) => a.id);
      if (dropIds.length) await deleteRunsInCloud(dropIds);
      setData((d) => {
        const kept = d.activities.filter((a) => !dropIds.includes(a.id));
        const keptRemoved = (d.removed ?? []).filter((a) => !dropIds.includes(a.id));
        const m = runs.length ? mergeWithRemoved(kept, keptRemoved, runs) : { activities: kept, removed: keptRemoved };
        const sources = d.sources.filter((x) => x.kind !== 'strava');
        sources.push({ kind: 'strava', connected: true, lastSyncAt: new Date().toISOString(), activityCount: m.activities.filter((a) => a.sourceIds.strava).length, lastError: undefined });
        // Rides, swims and gym sessions from Strava are cross-training; one deleted in Strava goes from the log too
        const log = (d.profile.log ?? []).filter((e) => !(e.importId?.startsWith('strava-') && gone.has(e.importId.slice(7))));
        const added = crossToLog(cross, log);
        const profile = added.length || log.length !== (d.profile.log ?? []).length ? { ...d.profile, log: [...log, ...added] } : d.profile;
        return { ...d, activities: m.activities, removed: m.removed, sources, profile };
      });
      await clear();
    } catch (e) {
      setData((d) => ({ ...d, sources: d.sources.map((x) => (x.kind === 'strava' ? { ...x, lastError: `Strava sync failed: ${friendlyError(e)}` } : x)) }));
    } finally {
      setStravaSyncing(false);
    }
  };
  const connectStrava = async () => {
    try { await startStravaConnect(); return undefined; } catch (e) { return friendlyError(e); }
  };
  const syncStravaNowRef = useRef(syncStravaNow);
  syncStravaNowRef.current = syncStravaNow;
  const completeStravaConnect = async (code: string, state: string, scope: string) => {
    try {
      await finishStravaConnect(code, state, scope);
      setData((d) => ({ ...d, sources: [...d.sources.filter((x) => x.kind !== 'strava'), { kind: 'strava', connected: true, activityCount: d.activities.filter((a) => a.sourceIds.strava).length }] }));
      // The last 30 days arrive in the background over a few seconds; pick them up shortly after connecting
      setTimeout(() => void syncStravaNowRef.current(), 8000);
      return undefined;
    } catch (e) {
      return friendlyError(e);
    }
  };
  const stravaFlag = data.mode === 'real' && (OPEN_TO_ALL.has('strava') || !!data.flags?.includes('strava'));
  useEffect(() => {
    if (!ready || !cloudReady || !stravaFlag) return;
    let live = true;
    const run = () => { stravaConnected().then((on) => { if (live && on) void syncStravaNowRef.current(); }); };
    run();
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { live = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [ready, cloudReady, stravaFlag]);

  // ---- Apple Health / Health Connect (phone app only) ----
  const syncHealthNow = async (justConnected = false) => {
    const kind = healthKind();
    if (!kind) return;
    const src = dataRef.current.sources.find((x) => x.kind === kind);
    if (!justConnected && !src?.connected) return;
    setHealthSyncing(true);
    try {
      const since = src?.lastSyncAt ? new Date(new Date(src.lastSyncAt).getTime() - 2 * 86400000).toISOString() : undefined;
      const runs = await syncHealth(since);
      setData((d) => {
        const base = d.mode === 'sample' ? { ...emptyData(), mode: 'real' as const, profile: { ...emptyData().profile, ...pickPrefs(d.profile) } } : d;
        const m = mergeWithRemoved(base.activities, base.removed, runs);
        const sources = base.sources.filter((x) => x.kind !== kind && x.kind !== 'sample');
        sources.push({ kind, connected: true, lastSyncAt: new Date().toISOString(), activityCount: m.activities.filter((a) => a.sourceIds[kind]).length });
        return { ...base, mode: 'real', activities: m.activities, removed: m.removed, sources };
      });
    } catch (e) {
      setData((d) => ({ ...d, sources: d.sources.map((x) => (x.kind === kind ? { ...x, lastError: `Sync failed: ${friendlyError(e)}` } : x)) }));
    } finally {
      setHealthSyncing(false);
    }
  };
  const connectHealth = async () => {
    const kind = healthKind();
    if (!kind) return 'Available in the iPhone and Android apps.';
    try {
      const r = await requestHealthAccess();
      if (!r.granted) return r.message;
      setData((d) => ({ ...d, sources: [...d.sources.filter((x) => x.kind !== kind), { kind, connected: true, activityCount: 0 }] }));
      void syncHealthNow(true);
      return r.message;
    } catch (e) {
      return friendlyError(e);
    }
  };
  const syncHealthNowRef = useRef(syncHealthNow);
  syncHealthNowRef.current = syncHealthNow;
  useEffect(() => {
    if (!isNative() || !ready) return;
    let remove: (() => void) | undefined;
    import('@capacitor/app').then(({ App }) => {
      App.addListener('resume', () => { void syncHealthNowRef.current(); }).then((h) => { remove = () => h.remove(); });
    });
    void syncHealthNowRef.current();
    return () => remove?.();
  }, [ready]);

  // ---- Push reminders: keep this device's subscription and time zone current ----
  useEffect(() => { if (ready && userId && data.mode === 'real') void refreshPush(); }, [ready, userId, data.mode]);

  // ---- Profile picture (private; never sent to the coach) ----
  const avatarPath = data.profile.avatar?.path;
  const avatarStamp = data.profile.avatar?.updatedAt;
  useEffect(() => {
    if (!avatarPath || !userId) { setAvatarSrc(undefined); return; }
    let live = true;
    avatarUrl(avatarPath).then((u) => { if (live) setAvatarSrc(u ? `${u}&v=${encodeURIComponent(avatarStamp ?? '')}` : undefined); });
    return () => { live = false; };
  }, [avatarPath, avatarStamp, userId]);
  const saveAvatar = async (jpeg: Blob) => {
    if (!userId) throw new Error('Log in to add a profile picture.');
    let path: string;
    try { path = await uploadAvatar(userId, jpeg); } catch (e) { throw new Error(friendlyError(e)); }
    setAvatarSrc(URL.createObjectURL(jpeg));
    updateProfile({ avatar: { path, updatedAt: new Date().toISOString() } });
    // The small copy other runners see on the Hub (only if the runner has a Hub profile; never blocks saving)
    void uploadSmallAvatar(userId, jpeg).then((p) => { forgetPhoto(p); return setHubPhoto(userId, p); }).catch(() => undefined);
  };
  const deleteAvatar = async () => {
    const path = dataRef.current.profile.avatar?.path;
    if (path) { try { await removeAvatar(path); } catch (e) { throw new Error(friendlyError(e)); } }
    if (userId) { forgetPhoto(smallAvatarPath(userId)); void setHubPhoto(userId, null).catch(() => undefined); }
    setAvatarSrc(undefined);
    updateProfile({ avatar: undefined });
  };

  /** Log out: clear this device, keep everything in the account. */
  const signOut = async () => {
    const uid = userId;
    window.clearTimeout(pushTimer.current);
    await disablePush().catch(() => undefined); // a shared device never shows the last person's reminders
    await logOut(); // session ends first, so nothing saves to this device afterwards
    if (uid) await clearUserCache(uid);
  };

  const value: Ctx = {
    ...derived, authReady, session, recovering, ready, loadError, data, syncError, legacyOffer, importState, coachBusy,
    retryLoad: () => setReloadKey((k) => k + 1), acceptLegacy, dismissLegacy,
    injuryCheckIn, healInjury, reopenInjury, markSegment,
    loadSample, startFresh, finishSetup, importFiles, logManualRun, updateProfile, saveRace, deleteRace, saveRaces, previewRaces, logFeedback, buildMyPlan, rebuildMyPlan, restorePreviousPlan, markRebuildSeen, moveSession, setRaceFlag, setPbFlag, mergeRuns, setRunHidden, deleteRun, undoableDelete, undoDelete, restoreRun, setRunShoe, answerGear, renameRun, fixRunDistance, resolveGap, editSession, resetSession, updateLog, saveStrength, setStrengthPrefs, saveHyrox, setHyroxPrefs, saveTemplate, scheduleTemplate, moveScheduled, saveCustomExercise, archiveCustomExercise, deleteTemplate, duplicateTemplate, starTemplate, editStrength, fixRunTime, hasFlag, linkRunToSession, skipSession, saveRecordedRun, addBodyCheckin, updateBody, handleMissed, swap, applyCoachProposal, setAdjust, addLog, removeLog, logSaved, undoLog, dismissLogSaved,
    reportIllness, clearIllness, analysisFor, sendCoach, clearCoach, exportData, deleteEverything, disconnectSource, connectHealth, syncHealthNow, healthSyncing, connectGarmin, completeGarminConnect, syncGarminNow, garminSyncing, connectStrava, completeStravaConnect, syncStravaNow, stravaSyncing,
    signOut, finishRecovery: () => setRecovering(false), avatarSrc, saveAvatar, deleteAvatar, planProblem, applyPlanOption, dismissPlanProblem: () => setPlanProblem(undefined),
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
