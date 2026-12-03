// A workout hidden inside an easy run (update 6, D7.1). An easy or recovery run that contains 2 km (or 6 minutes) of
// running clearly faster than easy pace is not an easy day: it is labelled ("Easy + 4 km fast"), counted as a hard
// day in readiness and load, said so in the run's feedback, and the next days are kept easy.
// It is read from the run's 400 m sections (or its laps), which are kept with every run, so the whole history can be
// checked without loading each run's track.
import type { Activity } from '../lib/types';
import type { TrainingPaces } from './fitness';
import { segmentPaces } from './derive-core';
import { dist, pace, type Units } from '../lib/format';

export interface HiddenWork { fastM: number; fastS: number; /** Average pace of the fast running, s/km */ paceS: number }

/** Clearly faster than easy: 4% quicker than the fast end of the easy range (4:14/km easy → 4:04/km) */
const FAST = 0.96;
const MIN_M = 2000, MIN_S = 360;

export function hiddenWork(a: Activity, paces: Pick<TrainingPaces, 'easy'> | undefined): HiddenWork | undefined {
  if (!paces || a.isRace || a.isTimeTrial || a.distanceM < 4000) return undefined;
  // From the track: 100 m sections, so a 2 km rep is not cut short at its ends. Stored ones are 400 m or the
  // watch's laps, so their length is the run's share.
  const fromTrack = a.streams?.length ? segmentPaces(a.streams, 100) : undefined;
  const segs = fromTrack?.length ? fromTrack : a.derived?.segs;
  if (!segs || segs.length < 6) return undefined;
  const len = fromTrack?.length ? 100 : a.distanceM / segs.length;
  const limit = paces.easy[0] * FAST;
  // Under 2:20/km is a GPS jump, not running. Only stretches of 400 m or more count: one quick section is a
  // downhill or a stride, not a workout.
  const isFast = (p: number) => p <= limit && p > 140;
  const need = Math.max(1, Math.round(400 / len));
  let fastM = 0, fastS = 0;
  for (let i = 0; i < segs.length;) {
    if (!isFast(segs[i])) { i++; continue; }
    let j = i; while (j < segs.length && isFast(segs[j])) j++;
    if (j - i >= need) for (let k = i; k < j; k++) { fastM += len; fastS += segs[k] * len / 1000; }
    i = j;
  }
  if (fastM < MIN_M && fastS < MIN_S) return undefined;
  // Fast nearly all the way is a run done too fast (the feedback already says so), not a workout inside an easy run
  if (fastM > a.distanceM * 0.7) return undefined;
  return { fastM: Math.round(fastM / 500) * 500, fastS: Math.round(fastS), paceS: fastS / (fastM / 1000) };
}

/** "4 km fast" */
export const fastText = (h: HiddenWork, units: Units) => `${dist(h.fastM, units, h.fastM % 1000 === 0 && units === 'km' ? 0 : 1)} fast`;
/** "Easy + 4 km fast" */
export const hiddenLabel = (base: string, h: HiddenWork, units: Units) => `${base.replace(/ run$/i, '')} + ${fastText(h, units)}`;
/** "4 km at 3:53/km" */
export const hiddenLine = (h: HiddenWork, units: Units) => `${dist(h.fastM, units, 1)} at ${pace(h.paceS, units)}`;
