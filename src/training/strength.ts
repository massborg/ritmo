// Strength for runners (update 3, §4, §5, §8). A small library of runner-specific exercises, the A and B routines,
// core and mobility, each in home (no equipment), home (light weights) and gym versions. A planned strength session
// stores only which routine, how hard and why; the exercise list is worked out when shown, from the library and the
// runner's choices (equipment, "Always use this instead", "Never give me…"), so a swap applies to every future
// session. Edits to one session's list are kept on that session only.

export type Equipment = 'none' | 'light' | 'gym';
export type Pattern = 'squat' | 'lunge' | 'hinge' | 'bridge' | 'calf' | 'plank' | 'side-plank' | 'core-floor' | 'step' | 'hop' | 'clam' | 'mobility';
export type ExTag = 'jumping' | 'gym' | 'floor' | 'balance' | 'knee-load' | 'weights';
export interface Exercise {
  id: string; name: string; pattern: Pattern; muscles: string[]; equipment: Equipment;
  /** Default dose: sets and reps, or seconds held */
  sets: number; reps?: number; seconds?: number; perSide?: boolean;
  load?: string; cues: string[]; tags: ExTag[];
  /** Extra filter groups in the free-strength builder (update 4): upper body, HYROX stations */
  groups?: ('upper' | 'hyrox')[];
  /** The athlete's own exercise (update 5, U2): tagged MINE, never put into a generated plan session */
  custom?: boolean; archived?: boolean;
  /** 'm': the amount is a distance in metres (a carry, a sled), kept in the reps field */
  unit?: 'm';
  /** How it is loaded, when the athlete said so: overrides the guess from the equipment */
  loadType?: 'added' | 'bodyweight' | 'band';
  /** The athlete's own note or a video link */
  note?: string;
}

/** An exercise the athlete added themselves, as stored in profile.strength.customExercises */
export type CustomGroup = 'legs' | 'hamstrings' | 'hips' | 'core' | 'upper' | 'plyo' | 'hyrox';
export interface CustomExercise {
  id: string; name: string; group: CustomGroup; measure: 'reps' | 'seconds' | 'distance'; loadType: 'added' | 'bodyweight' | 'band';
  equipment: Equipment; perSide?: boolean; sets: number; amount: number; note?: string; archived?: boolean; createdAt: string;
}
export const CUSTOM_GROUP_LABEL: Record<CustomGroup, string> = { legs: 'Legs', hamstrings: 'Hamstrings', hips: 'Hips', core: 'Core', upper: 'Upper', plyo: 'Plyo', hyrox: 'HYROX' };
const CUSTOM_SHAPE: Record<CustomGroup, { pattern: Pattern; muscles: string[] }> = {
  legs: { pattern: 'squat', muscles: ['quads', 'glutes'] }, hamstrings: { pattern: 'hinge', muscles: ['hamstrings'] }, hips: { pattern: 'bridge', muscles: ['hips', 'glutes'] },
  core: { pattern: 'plank', muscles: ['core'] }, upper: { pattern: 'mobility', muscles: [] }, plyo: { pattern: 'hop', muscles: ['calves'] }, hyrox: { pattern: 'mobility', muscles: [] },
};
/** A custom exercise in the library's own shape, so the builder, the recorder, history and progression treat it
 *  like any other */
export function toExercise(c: CustomExercise): Exercise {
  const shape = CUSTOM_SHAPE[c.group] ?? CUSTOM_SHAPE.legs;
  return {
    id: c.id, name: c.name, pattern: shape.pattern, muscles: shape.muscles, equipment: c.equipment, sets: c.sets,
    ...(c.measure === 'seconds' ? { seconds: c.amount } : { reps: c.amount }), unit: c.measure === 'distance' ? 'm' : undefined,
    perSide: c.perSide || undefined, cues: c.note && !/^https?:\/\//i.test(c.note) ? [c.note] : [], tags: c.group === 'plyo' ? ['jumping'] : [],
    groups: c.group === 'upper' ? ['upper'] : c.group === 'hyrox' ? ['hyrox'] : undefined, custom: true, archived: c.archived || undefined, loadType: c.loadType, note: c.note,
  };
}

export const EXERCISES: Exercise[] = [
  // Legs: squat and lunge patterns
  { id: 'bw-squat', name: 'Body-weight squat', pattern: 'squat', muscles: ['quads', 'glutes'], equipment: 'none', sets: 3, reps: 12, cues: ['Sit back, knees over toes', 'Chest up, heels down'], tags: ['knee-load'] },
  { id: 'goblet-squat', name: 'Goblet squat', pattern: 'squat', muscles: ['quads', 'glutes'], equipment: 'light', sets: 3, reps: 10, load: 'a dumbbell or kettlebell you can lift 12 times', cues: ['Hold the weight at your chest', 'Push the floor away'], tags: ['knee-load', 'weights'] },
  { id: 'back-squat', name: 'Barbell back squat', pattern: 'squat', muscles: ['quads', 'glutes'], equipment: 'gym', sets: 3, reps: 6, load: 'about 75% of your best, 2 reps in reserve', cues: ['Brace before each rep', 'Drive up through the whole foot'], tags: ['knee-load', 'gym', 'weights'] },
  { id: 'wall-sit', name: 'Wall sit', pattern: 'squat', muscles: ['quads'], equipment: 'none', sets: 3, seconds: 40, cues: ['Knees at 90 degrees', 'Back flat on the wall'], tags: ['knee-load'] },
  { id: 'split-squat', name: 'Split squat', pattern: 'lunge', muscles: ['quads', 'glutes'], equipment: 'none', sets: 3, reps: 10, perSide: true, cues: ['Back knee straight down', 'Front shin upright'], tags: ['knee-load', 'balance'] },
  { id: 'reverse-lunge', name: 'Reverse lunge', pattern: 'lunge', muscles: ['quads', 'glutes'], equipment: 'none', sets: 3, reps: 10, perSide: true, cues: ['Step back softly', 'Push through the front heel'], tags: ['knee-load', 'balance'] },
  { id: 'db-lunge', name: 'Dumbbell reverse lunge', pattern: 'lunge', muscles: ['quads', 'glutes'], equipment: 'light', sets: 3, reps: 8, perSide: true, load: 'light dumbbells', cues: ['Weights by your sides', 'Tall torso'], tags: ['knee-load', 'balance', 'weights'] },
  { id: 'bulgarian', name: 'Bulgarian split squat', pattern: 'lunge', muscles: ['quads', 'glutes'], equipment: 'none', sets: 3, reps: 8, perSide: true, load: 'body weight, then dumbbells', cues: ['Back foot on a bench', 'Lower straight down'], tags: ['knee-load', 'balance'] },
  { id: 'step-up', name: 'Step-up', pattern: 'step', muscles: ['quads', 'glutes'], equipment: 'none', sets: 3, reps: 10, perSide: true, cues: ['Whole foot on the step', 'Drive up, lower slowly'], tags: ['balance'] },
  { id: 'step-down', name: 'Slow step-down', pattern: 'step', muscles: ['quads'], equipment: 'none', sets: 3, reps: 8, perSide: true, cues: ['3 seconds down', 'Knee tracks over the toes'], tags: ['balance'] },
  { id: 'weighted-step-up', name: 'Step-up + load', pattern: 'step', muscles: ['quads', 'glutes'], equipment: 'light', sets: 3, reps: 8, perSide: true, load: 'dumbbells, 2 reps in reserve', cues: ['Whole foot on the step', 'Weights by your sides'], tags: ['knee-load', 'balance', 'weights'] },
  { id: 'rfe-weighted', name: 'Bulgarian split squat + load', pattern: 'lunge', muscles: ['quads', 'glutes'], equipment: 'light', sets: 3, reps: 8, perSide: true, load: 'dumbbells, 2 reps in reserve', cues: ['Back foot on a bench', 'Weights by your sides'], tags: ['knee-load', 'balance', 'weights'] },
  // Hinge and posterior chain
  { id: 'sl-rdl', name: 'Single-leg Romanian deadlift', pattern: 'hinge', muscles: ['hamstrings', 'glutes'], equipment: 'none', sets: 3, reps: 8, perSide: true, cues: ['Hips square', 'Long line from head to heel'], tags: ['balance'] },
  { id: 'db-rdl', name: 'Dumbbell Romanian deadlift', pattern: 'hinge', muscles: ['hamstrings', 'glutes'], equipment: 'light', sets: 3, reps: 10, load: 'dumbbells you can lift 12 times', cues: ['Push the hips back', 'Weights close to the legs'], tags: ['weights'] },
  { id: 'trap-deadlift', name: 'Trap-bar deadlift', pattern: 'hinge', muscles: ['hamstrings', 'glutes', 'back'], equipment: 'gym', sets: 3, reps: 5, load: 'heavy, 2 reps in reserve', cues: ['Brace, then stand up', 'Bar path straight'], tags: ['gym', 'weights'] },
  { id: 'glute-bridge', name: 'Glute bridge', pattern: 'bridge', muscles: ['glutes', 'hamstrings'], equipment: 'none', sets: 3, reps: 15, cues: ['Squeeze at the top', 'Ribs down'], tags: ['floor'] },
  { id: 'sl-bridge', name: 'Single-leg glute bridge', pattern: 'bridge', muscles: ['glutes', 'hamstrings'], equipment: 'none', sets: 3, reps: 10, perSide: true, cues: ['Hips level', 'Push through the heel'], tags: ['floor'] },
  { id: 'sl-hip-thrust', name: 'Single-leg hip thrust (shoulders on a sofa)', pattern: 'bridge', muscles: ['glutes', 'hamstrings'], equipment: 'none', sets: 3, reps: 10, perSide: true, cues: ['Shoulders on the sofa edge', 'Drive through the heel'], tags: [] },
  { id: 'hip-thrust', name: 'Hip thrust', pattern: 'bridge', muscles: ['glutes'], equipment: 'gym', sets: 3, reps: 8, load: 'barbell, 2 reps in reserve', cues: ['Shoulders on a bench', 'Chin tucked'], tags: ['gym', 'weights'] },
  // Calves and feet
  { id: 'calf-raise', name: 'Calf raise', pattern: 'calf', muscles: ['calves', 'achilles'], equipment: 'none', sets: 3, reps: 15, cues: ['All the way up', '3 seconds down'], tags: [] },
  { id: 'sl-calf-raise', name: 'Single-leg calf raise', pattern: 'calf', muscles: ['calves', 'achilles'], equipment: 'none', sets: 3, reps: 12, perSide: true, cues: ['Hold a wall for balance', 'Slow on the way down'], tags: ['balance'] },
  { id: 'bent-calf', name: 'Bent-knee calf raise', pattern: 'calf', muscles: ['calves', 'achilles'], equipment: 'none', sets: 3, reps: 12, cues: ['Knees slightly bent', 'Heels high'], tags: [] },
  { id: 'weighted-calf', name: 'Weighted calf raise', pattern: 'calf', muscles: ['calves', 'achilles'], equipment: 'light', sets: 3, reps: 12, load: 'a dumbbell in one hand', cues: ['Edge of a step', 'Full range'], tags: ['weights'] },
  { id: 'weighted-sl-calf', name: 'Weighted single-leg calf raise', pattern: 'calf', muscles: ['calves', 'achilles'], equipment: 'light', sets: 3, reps: 10, perSide: true, load: 'a dumbbell in one hand', cues: ['Edge of a step', 'Slow on the way down'], tags: ['balance', 'weights'] },
  { id: 'seated-calf', name: 'Seated calf raise (machine)', pattern: 'calf', muscles: ['calves'], equipment: 'gym', sets: 3, reps: 12, load: 'moderate', cues: ['Pause at the top', 'Slow lower'], tags: ['gym', 'weights'] },
  // Hips
  { id: 'clamshell', name: 'Clamshell', pattern: 'clam', muscles: ['hips', 'glutes'], equipment: 'none', sets: 2, reps: 15, perSide: true, cues: ['Feet together', 'Don\'t roll back'], tags: ['floor'] },
  { id: 'side-leg-raise', name: 'Side-lying leg raise', pattern: 'clam', muscles: ['hips', 'glutes'], equipment: 'none', sets: 2, reps: 15, perSide: true, cues: ['Toes forward', 'Slow and controlled'], tags: ['floor'] },
  { id: 'band-walk', name: 'Banded side walk', pattern: 'clam', muscles: ['hips', 'glutes'], equipment: 'light', sets: 2, reps: 12, perSide: true, load: 'a light band above the knees', cues: ['Stay low', 'Feet never touch'], tags: [] },
  // Core
  { id: 'plank', name: 'Plank', pattern: 'plank', muscles: ['core'], equipment: 'none', sets: 3, seconds: 40, cues: ['Straight line', 'Breathe'], tags: ['floor'] },
  { id: 'side-plank', name: 'Side plank', pattern: 'side-plank', muscles: ['core', 'hips'], equipment: 'none', sets: 2, seconds: 30, perSide: true, cues: ['Hips high', 'Stack the shoulders'], tags: ['floor'] },
  { id: 'side-plank-lift', name: 'Side plank with leg lift', pattern: 'side-plank', muscles: ['core', 'hips'], equipment: 'none', sets: 2, seconds: 30, perSide: true, cues: ['Hips high', 'Lift the top leg slowly'], tags: ['floor'] },
  { id: 'dead-bug', name: 'Dead bug', pattern: 'core-floor', muscles: ['core'], equipment: 'none', sets: 3, reps: 10, perSide: true, cues: ['Low back on the floor', 'Move slowly'], tags: ['floor'] },
  { id: 'bird-dog', name: 'Bird dog', pattern: 'core-floor', muscles: ['core', 'glutes'], equipment: 'none', sets: 3, reps: 10, perSide: true, cues: ['Reach long', 'Hips level'], tags: ['floor'] },
  { id: 'pallof', name: 'Pallof press', pattern: 'plank', muscles: ['core'], equipment: 'light', sets: 3, reps: 10, perSide: true, load: 'a band or cable', cues: ['Press straight out', 'Don\'t let it turn you'], tags: [] },
  { id: 'standing-march', name: 'Standing knee drive hold', pattern: 'step', muscles: ['core', 'hips'], equipment: 'none', sets: 3, seconds: 20, perSide: true, cues: ['Thigh level', 'Stand tall'], tags: ['balance'] },
  // Plyometrics
  { id: 'pogo', name: 'Pogo hops', pattern: 'hop', muscles: ['calves', 'achilles'], equipment: 'none', sets: 3, reps: 20, cues: ['Stiff ankles', 'Quick contacts'], tags: ['jumping'] },
  { id: 'skater', name: 'Skater bounds', pattern: 'hop', muscles: ['glutes', 'hips'], equipment: 'none', sets: 3, reps: 8, perSide: true, cues: ['Land softly', 'Stick the landing'], tags: ['jumping', 'balance'] },
  // Mobility
  { id: 'leg-swings', name: 'Leg swings', pattern: 'mobility', muscles: ['hips', 'hamstrings'], equipment: 'none', sets: 1, reps: 15, perSide: true, cues: ['Relaxed', 'Front to back, then side to side'], tags: [] },
  { id: 'hip-flexor', name: 'Kneeling hip-flexor stretch', pattern: 'mobility', muscles: ['hips'], equipment: 'none', sets: 2, seconds: 40, perSide: true, cues: ['Tuck the pelvis', 'Gentle lean forward'], tags: ['floor'] },
  { id: 'world-greatest', name: 'World\'s greatest stretch', pattern: 'mobility', muscles: ['hips', 'hamstrings', 'back'], equipment: 'none', sets: 2, reps: 5, perSide: true, cues: ['Long lunge', 'Rotate to the ceiling'], tags: ['floor'] },
  { id: 'ankle-rock', name: 'Ankle rocks', pattern: 'mobility', muscles: ['calves', 'ankles'], equipment: 'none', sets: 2, reps: 10, perSide: true, cues: ['Knee over toes', 'Heel down'], tags: [] },
  // Upper body and HYROX stations (update 4): for free strength and HYROX training, not used by the runner's routines
  { id: 'push-up', name: 'Push-up', pattern: 'plank', muscles: ['chest', 'arms', 'core'], equipment: 'none', sets: 3, reps: 10, cues: ['Body in one line', 'Chest to the floor'], tags: ['floor'], groups: ['upper'] },
  { id: 'db-row', name: 'Dumbbell row', pattern: 'hinge', muscles: ['back', 'arms'], equipment: 'light', sets: 3, reps: 10, perSide: true, load: 'a dumbbell, 2 reps in reserve', cues: ['Flat back', 'Elbow past the ribs'], tags: ['weights'], groups: ['upper'] },
  { id: 'band-pulldown', name: 'Band pull-down', pattern: 'mobility', muscles: ['back', 'arms'], equipment: 'light', sets: 3, reps: 15, load: 'a band fixed overhead', cues: ['Arms long', 'Pull to the hips, like the SkiErg'], tags: [], groups: ['upper', 'hyrox'] },
  { id: 'overhead-press', name: 'Overhead press', pattern: 'mobility', muscles: ['shoulders', 'arms'], equipment: 'light', sets: 3, reps: 8, load: 'dumbbells', cues: ['Ribs down', 'Press straight up'], tags: ['weights'], groups: ['upper'] },
  { id: 'wall-ball', name: 'Wall balls', pattern: 'squat', muscles: ['quads', 'glutes', 'shoulders'], equipment: 'light', sets: 3, reps: 20, load: 'a wall ball (4, 6 or 9 kg)', cues: ['Full squat', 'Throw to the target, catch and sink'], tags: ['knee-load', 'weights'], groups: ['hyrox'] },
  { id: 'farmers-carry', name: 'Farmers carry', pattern: 'mobility', muscles: ['core', 'arms'], equipment: 'light', sets: 4, seconds: 40, load: 'two kettlebells or dumbbells', cues: ['Tall posture', 'Short, quick steps'], tags: ['weights'], groups: ['hyrox'] },
  { id: 'sandbag-lunge', name: 'Sandbag lunges', pattern: 'lunge', muscles: ['quads', 'glutes'], equipment: 'light', sets: 3, reps: 12, perSide: true, load: 'a sandbag on the shoulders (10, 20 or 30 kg)', cues: ['Back knee to the floor', 'Stand up fully each step'], tags: ['knee-load', 'weights'], groups: ['hyrox'] },
  { id: 'burpee-broad-jump', name: 'Burpee broad jumps', pattern: 'hop', muscles: ['quads', 'glutes', 'chest'], equipment: 'none', sets: 4, reps: 8, cues: ['Chest to the floor', 'Jump forward with both feet'], tags: ['jumping', 'floor'], groups: ['hyrox'] },
  { id: 'sled-push', name: 'Sled push', pattern: 'lunge', muscles: ['quads', 'glutes', 'calves'], equipment: 'gym', sets: 4, seconds: 30, load: 'a loaded sled', cues: ['Arms straight, hips low', 'Short, powerful steps'], tags: ['gym', 'weights'], groups: ['hyrox'] },
  { id: 'sled-pull', name: 'Sled pull', pattern: 'hinge', muscles: ['back', 'hamstrings', 'arms'], equipment: 'gym', sets: 4, seconds: 30, load: 'a loaded sled and rope', cues: ['Sit back', 'Hand over hand'], tags: ['gym', 'weights'], groups: ['hyrox'] },
];
export const exById = new Map(EXERCISES.map((e) => [e.id, e]));

let customList: Exercise[] = [];
/** The athlete's own exercises join the library (called whenever the profile changes). Archived ones stay known,
 *  so old sessions still show their names, but are not offered. */
export function registerCustom(list: CustomExercise[] | undefined): void {
  for (const e of customList) exById.delete(e.id);
  customList = (list ?? []).filter((c) => c.id.startsWith('custom:')).map(toExercise);
  for (const e of customList) exById.set(e.id, e);
}
/** The whole library to choose from: Ritmo's exercises and the athlete's own (not the archived ones) */
export const library = (): Exercise[] => [...EXERCISES, ...customList.filter((e) => !e.archived)];
/** A name is taken when a library exercise or another of the athlete's own (archived or not) has it */
export const nameTaken = (name: string, exceptId?: string): boolean => { const n = name.trim().toLowerCase(); return !!n && [...EXERCISES, ...customList].some((e) => e.id !== exceptId && e.name.toLowerCase() === n); };

/** Why an alternative might suit someone better */
export function altReason(alt: Exercise, from: Exercise): string {
  const r: string[] = [];
  if (alt.equipment === 'none' && from.equipment !== 'none') r.push('no weights needed');
  if (alt.equipment === 'gym' && from.equipment !== 'gym') r.push('heavier, for the gym');
  if (alt.equipment === 'light' && from.equipment === 'none') r.push('adds light weights');
  if (from.tags.includes('balance') && !alt.tags.includes('balance')) r.push('easier on balance');
  if (from.tags.includes('knee-load') && !alt.tags.includes('knee-load')) r.push('knee-friendly');
  if (from.tags.includes('floor') && !alt.tags.includes('floor')) r.push('no floor work');
  if (from.tags.includes('jumping') && !alt.tags.includes('jumping')) r.push('no jumping');
  if (!r.length && alt.seconds && !from.seconds) r.push('a hold instead of reps');
  if (!r.length) r.push(`works the ${alt.muscles.slice(0, 2).join(' and ')} too`);
  return r.join(', ');
}
/** At least 3 alternatives for the same muscles, best matches first, leaving out what the runner never wants */
export function alternatives(id: string, never: string[] = []): { ex: Exercise; reason: string }[] {
  const from = exById.get(id);
  if (!from) return [];
  const score = (e: Exercise) => (e.pattern === from.pattern ? 3 : 0) + e.muscles.filter((m) => from.muscles.includes(m)).length;
  const ranked = EXERCISES.filter((e) => e.id !== id && !excluded(e, never) && e.muscles.some((m) => from.muscles.includes(m)))
    .sort((a, b) => score(b) - score(a)).map((ex) => ({ ex, reason: altReason(ex, from) }));
  // A useful choice: different reasons first (easier on balance, knee-friendly, no weights…), then the closest matches
  const out: typeof ranked = [];
  for (const a of ranked) if (out.length < 5 && !out.some((o) => o.reason === a.reason)) out.push(a);
  for (const a of ranked) if (out.length < 5 && !out.includes(a)) out.push(a);
  return out;
}

/** "Never give me…": exercise ids or categories */
export const NEVER_CATEGORIES: { value: string; label: string }[] = [
  { value: 'tag:jumping', label: 'Jumping' }, { value: 'tag:gym', label: 'Gym equipment' }, { value: 'tag:floor', label: 'Floor work' },
  { value: 'tag:weights', label: 'Weights' }, { value: 'tag:balance', label: 'Balance exercises' }, { value: 'tag:knee-load', label: 'Deep knee bends' },
];
export const excluded = (e: Exercise, never: string[]) => never.includes(e.id) || e.tags.some((t) => never.includes(`tag:${t}`));

export type Routine = 'A' | 'B' | 'core' | 'mobility';
export type Intensity = 'heavy' | 'moderate' | 'light';
/** Slots of each routine: the first exercise that fits the runner's equipment and choices fills each slot */
const SLOTS: Record<Routine, string[][]> = {
  A: [['back-squat', 'goblet-squat', 'bw-squat', 'wall-sit'], ['db-lunge', 'reverse-lunge', 'split-squat', 'step-up'], ['seated-calf', 'weighted-calf', 'sl-calf-raise', 'calf-raise'], ['hip-thrust', 'sl-bridge', 'glute-bridge'], ['pallof', 'plank', 'standing-march'], ['band-walk', 'clamshell', 'side-leg-raise'], ['pogo', 'ankle-rock']],
  B: [['trap-deadlift', 'db-rdl', 'sl-rdl', 'glute-bridge'], ['weighted-step-up', 'step-up', 'step-down', 'split-squat'], ['bent-calf', 'calf-raise'], ['sl-bridge', 'glute-bridge'], ['side-plank', 'pallof', 'standing-march'], ['dead-bug', 'bird-dog'], ['skater', 'leg-swings']],
  core: [['plank', 'pallof', 'standing-march'], ['side-plank', 'standing-march'], ['dead-bug', 'bird-dog'], ['bird-dog', 'standing-march'], ['glute-bridge', 'clamshell'], ['calf-raise', 'bent-calf']],
  mobility: [['leg-swings'], ['hip-flexor', 'leg-swings'], ['world-greatest', 'ankle-rock'], ['ankle-rock'], ['glute-bridge', 'calf-raise']],
};
export const ROUTINE_TITLE: Record<Routine, string> = { A: "Runner's strength A", B: "Runner's strength B", core: 'Core and hips', mobility: 'Mobility' };
const EQ_RANK: Record<Equipment, number> = { none: 0, light: 1, gym: 2 };

export interface StrengthPlan {
  routine: Routine; intensity: Intensity; why: string;
  /** This session's own list, when the runner edited it (that day only) */
  custom?: StrengthItem[];
  /** Extra exercises for this athlete, after the routine's own (HYROX: the hardest stations) */
  extra?: string[];
}
export interface StrengthItem { id: string; sets: number; reps?: number; seconds?: number; /** How this block is harder when there is no harder version of the exercise: "+ reps", "+ reps and a set" */ harder?: string }
/** What a free or saved workout starts from: its own last time and target, or the plan's when that is newer */
export function freeView<T extends StrengthPrefs>(p: T): T {
  const progress = { ...(p.progress ?? {}) };
  for (const [id, f] of Object.entries(p.freeProgress ?? {})) if (!progress[id] || (f.at ?? '') >= (progress[id].at ?? '')) progress[id] = f;
  const last = { ...(p.last ?? {}) };
  for (const [id, f] of Object.entries(p.freeLast ?? {})) if (!p.progress?.[id] || progress[id] === p.freeProgress?.[id] || !p.last?.[id]) last[id] = f;
  return { ...p, progress, last };
}
export interface StrengthPrefs { equipment?: Equipment; /** Weights are stored in kg and shown in this unit */ units?: 'kg' | 'lb'; swaps?: Record<string, string>; never?: string[]; last?: Record<string, { reps?: number; load?: number; seconds?: number }>; /** What each exercise's last session means for the next (update 3, §9) */ progress?: Record<string, ExProgress>; /** The same two for free and saved workouts (update 6, D7.4): they remember their own last time and next target without moving the plan */ freeLast?: Record<string, { reps?: number; load?: number; seconds?: number }>; freeProgress?: Record<string, ExProgress> }

/** Sets and reps for the intensity: heavy as planned, moderate one set fewer, light two sets and lighter */
const dose = (e: Exercise, k: Intensity): StrengthItem => ({ id: e.id, sets: k === 'heavy' ? e.sets : k === 'moderate' ? Math.max(2, e.sets - 1) : 2, ...(e.reps ? { reps: k === 'light' ? Math.max(6, Math.round(e.reps * 0.8)) : e.reps } : {}), ...(e.seconds ? { seconds: k === 'light' ? Math.round(e.seconds * 0.75) : e.seconds } : {}) });

/** The exercises of a planned strength session, for this runner */
/** `at`: the block and week of the session, and how many planned sessions in a row were skipped (2: a step back) */
export function resolveStrength(sp: StrengthPlan, p: StrengthPrefs = {}, at?: { block: number; week: BlockWeek; skips?: number }): { title: string; items: (StrengthItem & { ex: Exercise; load?: number; note?: string })[]; minutes: number; equipment: Equipment } {
  const eq = p.equipment ?? 'none', never = p.never ?? [];
  const swap = (id: string) => { const to = p.swaps?.[id]; return to && exById.has(to) && !excluded(exById.get(to)!, never) ? to : id; };
  let items: StrengthItem[];
  if (sp.custom) items = sp.custom.map((x) => ({ ...x, id: swap(x.id) }));
  else {
    const slots = SLOTS[sp.routine].slice(0, sp.intensity === 'light' ? 4 : sp.intensity === 'moderate' ? 5 : 7);
    const used = new Set<string>();
    items = [];
    // A new block brings the harder version of each movement (a step back after two skipped sessions)
    const level = at ? Math.max(1, at.block - ((at.skips ?? 0) >= 2 ? 1 : 0)) : 1;
    const fits = (e?: Exercise) => !!e && EQ_RANK[e.equipment] <= EQ_RANK[eq] && !excluded(e, never);
    for (const slot of slots) {
      const cands = [...slot.map(swap).map((id) => exById.get(id)), ...alternatives(slot[0], never).map((a) => a.ex)].filter(fits) as Exercise[];
      let ex: Exercise | undefined, base: Exercise | undefined;
      for (const c of cands) {
        const up = exById.get(levelFor(c.id, level, p))!;
        if (!used.has(up.id)) { ex = up; base = c; break; }
        if (!used.has(c.id)) { ex = c; break; }
      }
      if (!ex) continue;
      used.add(ex.id);
      const d = dose(ex, sp.intensity);
      // No harder version left for this block (update 4): the block still moves on, with more reps, then another set
      const stuck = !base ? 0 : Math.min(2, Array.from({ length: Math.max(0, level - 1) }, (_, k) => k + 2).filter((k) => levelFor(base!.id, k, p) === levelFor(base!.id, k - 1, p)).length);
      if (stuck >= 1) Object.assign(d, d.seconds ? { seconds: d.seconds + 10 * stuck } : { reps: (d.reps ?? 10) + 2 }, stuck >= 2 && !d.seconds ? { sets: d.sets + 1 } : {}, { harder: d.seconds ? '+ hold time' : stuck >= 2 ? '+ reps and a set' : '+ reps' });
      items.push(d);
    }
  }
  if (!sp.custom) for (const id of sp.extra ?? []) { const ex = exById.get(id); if (ex && !excluded(ex, never) && !items.some((x) => x.id === id)) items.push(dose(ex, sp.intensity)); }
  const prog = p.progress ?? {};
  const back = (at?.skips ?? 0) >= 2;
  const full = items.map((x) => {
    const pr = prog[x.id];
    if (at && sp.custom) {
      // The runner's own version of the day keeps its sets and reps; the weight still comes from the last session,
      // and the "Today" note is shown when it says the same reps
      const own = targetFor(x, pr, at.week, p.units);
      return { ...x, load: own.load, ...(own.note && own.reps === x.reps && own.seconds === x.seconds ? { note: own.note } : {}), ex: exById.get(x.id)! };
    }
    const t = at ? targetFor(x, back && pr ? { ...pr, next: 'back' } : pr, at.week, p.units) : { ...x };
    return { ...t, ex: exById.get(x.id)! };
  }).filter((x) => x.ex);
  // About 45 s a set plus the rest between sets
  const minutes = Math.max(10, Math.round(full.reduce((a, x) => a + x.sets * ((x.seconds ?? (x.reps ?? 10) * 3) + 60) * (x.ex.perSide ? 1.6 : 1), 0) / 60 / 5) * 5);
  const usedEq = full.reduce<Equipment>((m, x) => (EQ_RANK[x.ex.equipment] > EQ_RANK[m] ? x.ex.equipment : m), 'none');
  return { title: ROUTINE_TITLE[sp.routine], items: full, minutes, equipment: usedEq };
}

export const EQUIPMENT_LABEL: Record<Equipment, string> = { none: 'No equipment', light: 'Light weights', gym: 'Gym' };
/** "3 x 12", "3 x 10 each side", "2 x 30 s" */
export const doseText = (x: StrengthItem & { ex?: Exercise }) => `${x.sets} x ${x.seconds ? `${x.seconds} s` : x.reps ?? ''}${x.ex?.perSide ? ' each side' : ''}`;

// ---------------------------------------------------------------- Strength that progresses (update 3, §9)

/** Harder versions of each movement pattern, one step per block */
export const LADDERS: string[][] = [
  // One family for split squats and lunges, so a block never has two split-squat variants
  ['split-squat', 'reverse-lunge', 'bulgarian', 'rfe-weighted'],
  ['db-lunge', 'rfe-weighted'],
  ['bw-squat', 'goblet-squat', 'back-squat'],
  ['glute-bridge', 'sl-bridge', 'sl-hip-thrust', 'hip-thrust'],
  ['calf-raise', 'sl-calf-raise', 'weighted-sl-calf'],
  ['plank', 'side-plank', 'side-plank-lift'],
  ['step-down', 'step-up', 'weighted-step-up'],
  ['sl-rdl', 'db-rdl', 'trap-deadlift'],
  ['clamshell', 'side-leg-raise', 'band-walk'],
  ['dead-bug', 'bird-dog'],
];
/** The version of an exercise for a block (1 = the first): steps up its ladder, as far as equipment and choices allow */
export function levelFor(id: string, block: number, p: StrengthPrefs = {}): string {
  const ladder = LADDERS.find((l) => l.includes(id));
  if (!ladder || block <= 1) return id;
  const eq = p.equipment ?? 'none', never = p.never ?? [];
  let at = ladder.indexOf(id);
  // Exercises the runner swapped away for good ("Always use this instead") are never brought back by a new block
  const away = new Set(Object.entries(p.swaps ?? {}).filter(([, to]) => !!to).map(([from]) => from));
  // One rung per block; a rung the runner can't do (equipment) or doesn't want is skipped for the next one that fits
  for (let k = 1; k < block; k++) {
    const nx = ladder.findIndex((id, i) => i > at && !!exById.get(id) && EQ_RANK[exById.get(id)!.equipment] <= EQ_RANK[eq] && !excluded(exById.get(id)!, never) && !away.has(id));
    if (nx < 0) break;
    at = nx;
  }
  return ladder[at];
}

export type BlockWeek = 1 | 2 | 3 | 4;
export const WEEK_FOCUS: Record<BlockWeek, { name: string; focus: string }> = {
  1: { name: 'Learn', focus: 'Learn the movements: smooth reps, stop with 3 in reserve.' },
  2: { name: 'Build', focus: 'Build: a couple more reps on each set.' },
  3: { name: 'Load', focus: 'Add load: a little more weight, or a harder version.' },
  4: { name: 'Lighter', focus: 'A lighter week: fewer sets, so you come back fresh.' },
};
/**
 * Which strength block and week a date is in. Blocks follow the plan's own rhythm: a lighter running week (or the
 * taper and race week) is always week 4 of a block, and a new block starts after it.
 */
export function blockOf(weeks: { start: string; cutback?: boolean; phase?: string }[] | undefined, date: string): { block: number; week: BlockWeek } {
  const list = [...(weeks ?? [])].sort((a, b) => a.start.localeCompare(b.start)).filter((w) => w.start <= date);
  let block = 1, week = 0;
  for (const w of list) {
    const lighter = !!w.cutback || w.phase === 'taper' || w.phase === 'recovery';
    if (week >= 4) { block++; week = 0; }
    week = lighter ? 4 : Math.min(3, week + 1);
  }
  return { block, week: (Math.max(1, week) as BlockWeek) };
}

/** What the last session of an exercise says about the next one */
export interface ExProgress { reps?: number; load?: number; seconds?: number; next: 'up' | 'repeat' | 'back'; at: string; /** The next session's target by double progression (update 4, task 4b) */ target?: { reps?: number; seconds?: number; load?: number; note: string } }
/**
 * Session to session: all sets done and rated OK or easier (effort 7 or less): progress (+1 rep, +5 s, or +2 kg when
 * it has load). Rated hard (8 or more) or sets missed: repeat.
 */
export function nextAfter(done: { reps?: number; load?: number; seconds?: number }[], planned: number, rpe: number | undefined): ExProgress['next'] {
  if (done.length < planned) return 'repeat';
  if ((rpe ?? 6) >= 8) return 'repeat';
  return 'up';
}
/** The target for the next session of an exercise, from its last result (or the plan's dose) */
/** A progression note in the runner's current unit. Notes are stored as written when the session was saved, so
 *  a weight in them can be in the other unit after kg/lb is changed: "at 25 kg" becomes "at 55 lb". */
export function noteInUnit(note: string | undefined, unit: 'kg' | 'lb'): string | undefined {
  if (!note) return note;
  const LB = 2.2046226218;
  return note.replace(/(\d+(?:\.\d+)?) (kg|lb)\b/g, (m, n: string, u: string) => {
    if (u === unit) return m;
    const kg = u === 'lb' ? Number(n) / LB : Number(n);
    return unit === 'lb' ? `${Math.round(kg * LB * 2) / 2} lb` : `${Math.round(kg * 100) / 100} kg`;
  });
}
export function targetFor(x: StrengthItem, pr: ExProgress | undefined, week: BlockWeek, unit: 'kg' | 'lb' = 'kg'): StrengthItem & { load?: number; note?: string } {
  // Loads in the notes are in the runner's unit (lb to the nearest 0.5, as everywhere else)
  const w = (kg: number) => (unit === 'lb' ? `${Math.round(kg * 2.2046226218 * 2) / 2} lb` : `${kg} kg`);
  const lighter = week === 4;
  const base: StrengthItem & { load?: number; note?: string } = { ...x };
  if (week === 2 && base.reps) base.reps += 2;
  if (week === 2 && base.seconds) base.seconds += 10;
  if (lighter) { base.sets = Math.max(2, base.sets - 1); if (base.reps) base.reps = Math.max(6, Math.round(base.reps * 0.8)); }
  if (!pr) return base;
  const k = pr.next === 'up' ? 1 : pr.next === 'back' ? -1 : 0;
  // Double progression (update 4, task 4b): reps up to the top of the range, then more load and back to the bottom
  if (pr.target && k >= 0) {
    if (pr.target.load != null) base.load = pr.target.load;
    if (pr.target.seconds && base.seconds) base.seconds = pr.target.seconds; else if (pr.target.reps && base.reps) base.reps = pr.target.reps;
    base.note = noteInUnit(pr.target.note, unit);
    if (lighter) { base.sets = Math.max(2, x.sets - 1); base.note = `${base.note}, lighter week`; }
    return base;
  }
  if (pr.load) { base.load = Math.max(0, pr.load + 2 * k); if (pr.reps) base.reps = pr.reps; base.note = k > 0 ? `+${w(2)} (to ${w(base.load)})` : k < 0 ? `a step back (${w(base.load)})` : `same as last time (${w(pr.load)})`; }
  else if (pr.seconds && base.seconds) { base.seconds = Math.max(10, pr.seconds + 5 * k); base.note = k > 0 ? `+5 s (to ${base.seconds} s)` : k < 0 ? `a step back (${base.seconds} s)` : `same as last time (${pr.seconds} s)`; }
  else if (pr.reps && base.reps) { base.reps = Math.max(4, Math.min((x.reps ?? 10) + 6, pr.reps + k)); base.note = k > 0 ? `+${base.reps - pr.reps} reps (to ${base.reps})` : k < 0 ? `a step back (${base.reps} reps)` : `same as last time (${pr.reps} reps)`; }
  if (lighter) { base.sets = Math.max(2, x.sets - 1); base.note = `${base.note ? `${base.note}, ` : ''}lighter week`; }
  return base;
}

/** Planned strength sessions in a row (most recent first, before `date`) that passed without a workout */
export function skippedInARow(sessions: { id: string; date: string; strengthPlan?: unknown }[], loggedIds: Set<string>, date: string): number {
  const past = sessions.filter((s) => s.strengthPlan && s.date < date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  let n = 0;
  for (const s of past) { if (loggedIds.has(s.id)) break; n++; }
  return n;
}
