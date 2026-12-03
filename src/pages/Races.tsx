// Several races at once (update 6, D5).
// "Your races": the season on a line, with a card for each race saying what it does to the plan.
// "Add races": every race entered in one go, one of them the main race, with live checks and a preview of what
// saving changes in the plan. The same form edits one race.
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, Plus, Trash2, X } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { AppHeader } from '../components/app';
import { Empty, StatusLine } from '../components/ui';
import { Chips, ConfirmSheet, DateField, DurationField, Stepper } from '../components/inputs';
import { daysBetween, distanceLabel, duration, parseYmd, uid, ymd } from '../lib/format';
import type { Race, RacePriority } from '../lib/types';
import { isHyroxRace, mainRace, raceChecks, raceEffect, raceNotes, raceWordOf, type RaceOption } from '../training/multi-race';

const KIND_LABEL: Record<RacePriority, string> = { A: 'A · Main race', B: 'B · Tune-up', C: 'C · Training race' };
const PRIO_OPTS: { value: RacePriority; label: string }[] = [{ value: 'A', label: 'A Main' }, { value: 'B', label: 'B Tune-up' }, { value: 'C', label: 'C Training' }];
const day = (d: string, year = false) => parseYmd(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
const monthOf = (d: string) => parseYmd(d).toLocaleDateString('en-GB', { month: 'short' });

export default function Races() {
  const { data, today } = useApp();
  const t = ymd(today);
  const upcoming = useMemo(() => data.races.filter((r) => r.date >= t).sort((a, b) => a.date.localeCompare(b.date)), [data.races, t]);
  const past = useMemo(() => data.races.filter((r) => r.date < t).sort((a, b) => b.date.localeCompare(a.date)), [data.races, t]);
  const a = mainRace(data.races, t);
  const checks = raceChecks(data.races, t);
  // The main race first, then the others as they come
  const cards = [...(a ? [a] : []), ...upcoming.filter((r) => r.id !== a?.id)];
  const from = parseYmd(t), last = upcoming.length ? parseYmd(upcoming[upcoming.length - 1].date) : from;
  const span = Math.max(1, daysBetween(from, last));
  const line = (r: Race) => [day(r.date, parseYmd(r.date).getFullYear() !== today.getFullYear()), isHyroxRace(r) ? 'HYROX' : distanceLabel(r.distanceM), r.goalS ? `goal ${duration(r.goalS)}` : ''].filter(Boolean).join(' · ');
  return (
    <div className="stack-lg">
      <AppHeader title="Your races" back right={<Link to="/races/add" className="btn btn-small btn-primary"><Plus size={18} strokeWidth={2} aria-hidden="true" />Add races</Link>} />
      <p className="muted">One main race sets the plan. Races before it fit around it.</p>
      {upcoming.length === 0 ? (
        <Empty title="No races yet" action={<Link to="/races/add" className="btn btn-primary">Add races</Link>}>Add every race you have entered. Ritmo builds the plan towards your main race and fits the others around it.</Empty>
      ) : (
        <>
          <section className="card stack" aria-labelledby="season">
            <h2 id="season" className="eyebrow">Season · {monthOf(t)} → {monthOf(upcoming[upcoming.length - 1].date)}</h2>
            <div className="season" role="list" aria-label="Your races in date order">
              {upcoming.map((r) => (
                <Link key={r.id} role="listitem" to={`/races/add?edit=${r.id}`} className={`season-mark p${r.priority}`} style={{ left: `${Math.min(100, Math.max(0, (daysBetween(from, parseYmd(r.date)) / span) * 100))}%` }} aria-label={`${r.priority} race: ${r.name}, ${day(r.date)}`}>
                  <span className="season-dot" aria-hidden="true">{r.priority}</span>
                  <span className="caption" aria-hidden="true">{parseYmd(r.date).getDate()} {monthOf(r.date)}</span>
                </Link>
              ))}
            </div>
          </section>
          {checks.map((w) => <div key={w.id} className="race-check" role="status"><p style={{ margin: 0 }}><strong>Check:</strong> {w.text}</p></div>)}
          <ul className="list stack" style={{ gap: 'var(--s3)' }}>
            {cards.map((r) => {
              return (
                <li key={r.id}>
                  <Link to={`/races/add?edit=${r.id}`} className={`card stack-sm race-card p${r.priority}`} aria-label={`${r.name}: edit, or change its priority`}>
                    <span className="row-between"><span className={`race-kind p${r.priority}`}>{KIND_LABEL[r.priority]}</span><ChevronRight size={18} strokeWidth={2} aria-hidden="true" /></span>
                    <span className="title">{r.name}</span>
                    <span className="caption">{line(r)}</span>
                    <span>{raceEffect(r, a)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {past.length > 0 && (
        <section className="card stack" aria-labelledby="past">
          <h2 id="past" className="title">Past races</h2>
          <ul className="list">
            {past.map((r) => <li key={r.id}><Link to={`/race/${r.id}`} className="list-item row-between"><span className="stack-sm" style={{ gap: 0 }}><span className="label">{r.name}</span><span className="caption">{day(r.date, true)} · {raceWordOf(r)}</span></span><ChevronRight size={18} strokeWidth={2} aria-hidden="true" /></Link></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Add races

type DistKey = '5000' | '10000' | '21097.5' | '42195' | 'hyrox' | 'custom';
interface Row { id: string; name: string; date: string; dist: DistKey; customKm?: number; goalS?: number; priority: RacePriority; asLongRun?: boolean; open: boolean; base?: Race }
const DIST_OPTS: { value: DistKey; label: string }[] = [{ value: '5000', label: '5K' }, { value: '10000', label: '10K' }, { value: '21097.5', label: 'Half' }, { value: '42195', label: 'Marathon' }, { value: 'hyrox', label: 'HYROX' }, { value: 'custom', label: 'Other' }];
const rowM = (r: Row) => (r.dist === 'hyrox' ? 8000 : r.dist === 'custom' ? Math.round((r.customKm ?? 0) * 10) * 100 : Number(r.dist));
const rowName = (r: Row) => r.name.trim() || (r.dist === 'hyrox' ? 'HYROX race' : rowM(r) ? `${distanceLabel(rowM(r))} race` : 'Race');
const toRace = (r: Row): Race => ({ ...(r.base ?? { courseType: 'road' as const }), id: r.id, name: rowName(r), date: r.date, distanceM: rowM(r), goalS: r.goalS, priority: r.priority, kind: r.dist === 'hyrox' ? 'hyrox' : r.base?.kind === 'hyrox' ? 'road' : r.base?.kind ?? 'road', asLongRun: r.asLongRun || undefined });
const fromRace = (x: Race, open: boolean): Row => {
  const known = (['5000', '10000', '21097.5', '42195'] as DistKey[]).find((k) => Math.abs(Number(k) - x.distanceM) < 1);
  return { id: x.id, name: x.name, date: x.date, dist: isHyroxRace(x) ? 'hyrox' : known ?? 'custom', customKm: known ? undefined : Math.round(x.distanceM / 100) / 10, goalS: x.goalS, priority: x.priority, asLongRun: x.asLongRun, open, base: x };
};

export function AddRaces() {
  const nav = useNavigate();
  const [q] = useSearchParams();
  const editId = q.get('edit') ?? undefined;
  const { data, today, saveRaces, previewRaces, plan } = useApp();
  const t = ymd(today);
  const editing = editId ? data.races.find((r) => r.id === editId) : undefined;
  const hasA = data.races.some((r) => r.date >= t && r.priority === 'A');
  const blank = (prio: RacePriority): Row => ({ id: uid(), name: '', date: '', dist: '10000', priority: prio, open: true });
  const [rows, setRows] = useState<Row[]>(() => (editing ? [fromRace(editing, true)] : [blank(hasA ? 'B' : 'A')]));
  // Races already saved that an option here changed ("Make City Half a B race"): saved with the rest
  const [touched, setTouched] = useState<Race[]>([]);
  const [err, setErr] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => {
    if (r.id === id) return { ...r, ...patch };
    // One main race: choosing A here makes another A in this form a B
    return patch.priority === 'A' && r.priority === 'A' ? { ...r, priority: 'B' as const } : r;
  }));
  const add = () => setRows((rs) => [...rs.map((r) => ({ ...r, open: false })), blank(hasA || rs.some((r) => r.priority === 'A') ? 'B' : 'A')]);
  const remove = (id: string) => setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.id !== id) : rs));

  const ready = rows.filter((r) => r.date && rowM(r) > 0);
  const others = data.races.filter((r) => !rows.some((x) => x.id === r.id) && !touched.some((x) => x.id === r.id));
  const all = useMemo(() => [...others, ...touched, ...ready.map(toRace)], [others, touched, ready]);
  const checks = raceChecks(all, t);
  const notes = raceNotes(all, t);
  const mine = new Set(ready.map((r) => r.id));
  const shown = checks.filter((w) => w.id === 'no-a' || w.raceIds.some((id) => mine.has(id)));
  const preview = useMemo(() => (ready.length && ready.length === rows.length ? previewRaces([...touched, ...ready.map(toRace)]) : undefined), // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(ready.map(toRace)), touched, rows.length, !!plan]);
  const apply = (o: RaceOption) => {
    for (const s of o.set) {
      if (rows.some((r) => r.id === s.id)) set(s.id, { ...(s.priority ? { priority: s.priority } : {}), ...(s.asLongRun !== undefined ? { asLongRun: s.asLongRun } : {}) });
      else {
        const x = [...touched, ...data.races].find((r) => r.id === s.id);
        if (x) setTouched((ts) => [...ts.filter((r) => r.id !== x.id), { ...x, ...(s.priority ? { priority: s.priority } : {}), ...(s.asLongRun !== undefined ? { asLongRun: s.asLongRun || undefined } : {}) }]);
      }
    }
  };
  const save = () => {
    const bad = rows.find((r) => !r.date || !rowM(r));
    if (bad) { setRows((rs) => rs.map((r) => ({ ...r, open: r.id === bad.id }))); setErr(!bad.date ? `Choose the date of ${rowName(bad)}.` : 'Choose a distance.'); return; }
    if (!all.some((r) => r.date >= t && r.priority === 'A')) { setErr('Choose one A race: the plan is built towards it.'); return; }
    saveRaces([...touched, ...rows.map(toRace)]);
    nav('/races', { replace: true });
  };
  const n = rows.length;
  const summary = (r: Row) => [r.date ? day(r.date, true) : 'No date yet', r.dist === 'hyrox' ? 'HYROX' : rowM(r) ? distanceLabel(rowM(r)) : '', r.goalS ? `goal ${duration(r.goalS)}` : ''].filter(Boolean).join(' · ');

  if (editId && !editing) return <Empty title="Race not found" action={<Link to="/races" className="btn">Your races</Link>} />;
  return (
    <div className="stack-lg">
      <AppHeader title={editing ? 'Edit race' : 'Add races'} large={false} right={<button type="button" className="btn btn-ghost btn-small" aria-label="Close" onClick={() => nav(-1)}><X size={20} strokeWidth={2} aria-hidden="true" /></button>} />
      {!editing && <p className="muted">Add every race you've entered. Pick one main race; the others fit around it.</p>}
      {rows.map((r, i) => (
        <section key={r.id} className={`card stack race-row${r.open ? ' open' : ''}`} aria-label={`Race ${i + 1}`}>
          {!r.open ? (
            <>
              <div className="row-between" style={{ alignItems: 'flex-start', gap: 8 }}>
                <button type="button" className="stack-sm" style={{ gap: 0, textAlign: 'left', background: 'none', border: 0, padding: 0, color: 'inherit', flex: 1, minHeight: 44 }} aria-label={`Edit race ${i + 1}: ${rowName(r)}`} onClick={() => setRows((rs) => rs.map((x) => ({ ...x, open: x.id === r.id })))}>
                  <span className="title">{i + 1} · {rowName(r)}</span>
                  <span className="caption">{summary(r)}</span>
                </button>
                {n > 1 && <button type="button" className="btn btn-ghost btn-small" aria-label={`Remove ${rowName(r)}`} onClick={() => remove(r.id)}><Trash2 size={18} strokeWidth={2} aria-hidden="true" /></button>}
              </div>
              <Chips<RacePriority> label="Priority" value={r.priority} onChange={(v) => set(r.id, { priority: v })} options={PRIO_OPTS} />
            </>
          ) : (
            <>
              <div className="row-between" style={{ gap: 8 }}>
                <label htmlFor={`rn-${r.id}`} className="label">{editing ? 'Race name' : `${i + 1} · Race name`}</label>
                {n > 1 && <button type="button" className="btn btn-ghost btn-small" aria-label={`Remove race ${i + 1}`} onClick={() => remove(r.id)}><Trash2 size={18} strokeWidth={2} aria-hidden="true" /></button>}
              </div>
              <input id={`rn-${r.id}`} className="input" value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} autoComplete="off" placeholder="For example, City Half Marathon" />
              <DateField id={`rd-${r.id}`} label="Date" value={r.date} onChange={(d) => { set(r.id, { date: d }); setErr(''); }} min={t} />
              <Chips<DistKey> label="Distance" value={r.dist} onChange={(v) => set(r.id, { dist: v })} options={DIST_OPTS} />
              {r.dist === 'custom' && <Stepper id={`rk-${r.id}`} label="Distance" unit="km" decimal value={r.customKm} onChange={(v) => set(r.id, { customKm: v })} min={1} max={250} />}
              <DurationField id={`rg-${r.id}`} label="Goal time (optional)" value={r.goalS} onChange={(v) => set(r.id, { goalS: v })} />
              <Chips<RacePriority> label="Priority" value={r.priority} onChange={(v) => set(r.id, { priority: v })} options={PRIO_OPTS} />
              {r.asLongRun && <label className="row" style={{ gap: 8, minHeight: 44 }}><input type="checkbox" checked onChange={() => set(r.id, { asLongRun: false })} />Run it as a long run, not raced</label>}
            </>
          )}
        </section>
      ))}
      {!editing && <button type="button" className="btn btn-block" onClick={add}><Plus size={18} strokeWidth={2} aria-hidden="true" />Add another race</button>}

      <div className="stack-sm" aria-live="polite">
        {shown.map((w) => (
          <div key={w.id} className="race-check stack-sm">
            <p style={{ margin: 0 }}><strong>Check:</strong> {w.text}</p>
            {w.options && <div className="row wrap" style={{ gap: 8 }}>{w.options.map((o) => <button key={o.label} type="button" className="btn btn-small" onClick={() => apply(o)}>{o.label}</button>)}</div>}
          </div>
        ))}
        {!shown.length && notes.filter((_, i) => i < 3).map((x) => <div key={x} className="race-check ok"><p style={{ margin: 0 }}><strong>Check:</strong> {x}</p></div>)}
        {preview?.problem && <StatusLine kind="warning">{preview.problem}</StatusLine>}
        {preview && !preview.problem && (
          <div className="well stack-sm" data-testid="race-preview">
            <p className="label" style={{ margin: 0 }}>{!plan ? 'Saving builds your plan.' : preview.changed === 0 ? 'Your plan stays as it is.' : `Saving changes ${preview.changed} session${preview.changed === 1 ? '' : 's'} in your plan.`}</p>
            {preview.lines.map((l) => <p key={l} className="caption" style={{ margin: 0 }}>{l}</p>)}
          </div>
        )}
      </div>
      {err && <StatusLine kind="danger">{err}</StatusLine>}
      <button type="button" className="btn btn-primary btn-block" onClick={save}>{editing ? 'Save and update my plan' : `Save ${n} race${n === 1 ? '' : 's'} and update my plan`}</button>
      {editing && (
        <div className="row wrap">
          <Link to={`/race/${editing.id}`} className="btn">Race page</Link>
          <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(true)}><Trash2 size={18} strokeWidth={2} aria-hidden="true" />Delete race</button>
        </div>
      )}
      <ConfirmSheet open={confirmDelete} title="Delete this race?" confirm="Delete race" danger onClose={() => setConfirmDelete(false)} onConfirm={() => { saveRaces([], [editing!.id]); nav('/races', { replace: true }); }}>
        <p>{editing?.name} is removed and your plan is rebuilt without it.</p>
      </ConfirmSheet>
    </div>
  );
}
