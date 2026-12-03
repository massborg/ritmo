export type Units = 'km' | 'mi';
const MI = 1609.344;

export const toUnit = (m: number, u: Units) => (u === 'km' ? m / 1000 : m / MI);

export function dist(m: number, u: Units, digits = 1): string {
  return `${toUnit(m, u).toFixed(digits)} ${u}`;
}

export function distNum(m: number, u: Units, digits = 1): string {
  return toUnit(m, u).toFixed(digits);
}

export function duration(s: number): string {
  s = Math.round(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function durationWords(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** A length of time in words, never like a clock: "20 min", "1 h 05 min" (update 6, D4) */
export function minutesText(s: number): string {
  const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** pace in seconds per km -> "4:35/km" or per mile */
export function pace(sPerKm: number, u: Units, withUnit = true): string {
  if (!isFinite(sPerKm) || sPerKm <= 0) return '–';
  const s = u === 'km' ? sPerKm : sPerKm * (MI / 1000);
  const m = Math.floor(s / 60);
  let sec = Math.round(s % 60);
  let mm = m;
  if (sec === 60) {
    mm += 1;
    sec = 0;
  }
  return `${mm}:${String(sec).padStart(2, '0')}${withUnit ? `/${u}` : ''}`;
}

export function paceRange(a: number, b: number, u: Units) {
  return `${pace(a, u, false)}–${pace(b, u)}`;
}

export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The day a run was done on the runner's own calendar. Start times are stored as moments in time (UTC), so the
 *  first ten characters are the UTC day: an evening run west of UTC, or an early run east of it, is another day. */
const dayCache = new Map<string, string>();
export function runDay(startTime: string): string {
  let d = dayCache.get(startTime);
  if (!d) { const t = new Date(startTime); d = Number.isNaN(t.getTime()) ? startTime.slice(0, 10) : ymd(t); if (dayCache.size > 20000) dayCache.clear(); dayCache.set(startTime, d); }
  return d;
}

export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

export const daysBetween = (a: Date, b: Date) =>
  Math.round((parseYmd(ymd(b)).getTime() - parseYmd(ymd(a)).getTime()) / 86400000);

/** Monday-based weekday 0..6 */
/** Whole days from today to a date (0 = today). The one countdown used everywhere. */
export const daysUntil = (today: Date, date: string) => daysBetween(parseYmd(ymd(today)), parseYmd(date));

export const weekday = (d: Date) => (d.getDay() + 6) % 7;

export const startOfWeek = (d: Date) => addDays(parseYmd(ymd(d)), -weekday(d));

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function longDate(d: Date) {
  return `${DAY_NAMES[weekday(d)]} ${d.getDate()} ${MONTHS_LONG[d.getMonth()]}`;
}
export function shortDate(d: Date) {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function relTime(iso: string, now = new Date()) {
  const diff = (now.getTime() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return `${Math.round(diff / 86400)} days ago`;
}

export const uid = () =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
  Math.random().toString(36).slice(2) + Date.now().toString(36);

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export const RACE_DISTANCES: { label: string; m: number }[] = [
  { label: '5K', m: 5000 },
  { label: '10K', m: 10000 },
  { label: 'Half marathon', m: 21097.5 },
  { label: 'Marathon', m: 42195 },
];

export function distanceLabel(m: number) {
  const r = RACE_DISTANCES.find((x) => Math.abs(x.m - m) < 60);
  return r ? r.label : `${(m / 1000).toFixed(1)} km`;
}

/** Parse "15:30", "1:13:37" or "45" (minutes) into seconds */
export function parseTime(t: string): number | undefined {
  const s = t.trim().replace(/[^\d:.,]/g, '');
  if (!s) return undefined;
  const parts = s.split(':').map((x) => Number(x.replace(',', '.')));
  if (parts.some((x) => !isFinite(x) || x < 0)) return undefined;
  if (parts.length === 1) return Math.round(parts[0] * 60);
  if (parts.length === 2) return parts[1] < 60 ? Math.round(parts[0] * 60 + parts[1]) : undefined;
  if (parts.length === 3) return parts[1] < 60 && parts[2] < 60 ? Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]) : undefined;
  return undefined;
}

/**
 * A step's detail in the runner's units. In miles the step's pace is formatted from its own numbers (as "Target
 * pace" is), not converted from the rounded per-km text, so the two never differ by a second.
 */
export function localiseStep(detail: string, stepPace: [number, number] | undefined, u: Units): string {
  if (u === 'km' || !stepPace) return localise(detail, u);
  const kmText = `${paceRange(stepPace[0], stepPace[1], 'km')}`;
  return localise(detail.includes(kmText) ? detail.replace(kmText, paceRange(stepPace[0], stepPace[1], u)) : detail, u);
}

/** Show plan text in the runner's units: "4:13–4:44/km" and "12.6 km" become per-mile and miles. */
export function localise(text: string, u: Units): string {
  if (u === 'km') return text;
  const toMi = (s: number) => s * (MI / 1000);
  const fmt = (s: number) => { const r = Math.round(s); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`; };
  const sec = (m: string) => { const [a, b] = m.split(':').map(Number); return a * 60 + b; };
  return text
    .replace(/(\d+:\d\d)–(\d+:\d\d)\/km/g, (_, a, b) => `${fmt(toMi(sec(a)))}–${fmt(toMi(sec(b)))}/mi`)
    .replace(/(\d+:\d\d)\/km/g, (_, a) => `${fmt(toMi(sec(a)))}/mi`)
    .replace(/(\d+(?:\.\d+)?) ?km\b/g, (_, n) => { const m = Number(n) / 1.609344; return `${m.toFixed(m >= 20 ? 0 : 1)} mi`; });
}

/** "Ryan" from "Ryan Example": how the Coach greets (update 6, D7.6) */
export const firstName = (name: string | undefined): string => (name ?? '').trim().split(/\s+/)[0] ?? '';
