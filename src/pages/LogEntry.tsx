// One logged entry (update 5, U1): another sport, a strength session or a note. Shown in full, with edit and
// delete. A HYROX session has its own summary page and is sent there.
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Check } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { AppHeader } from '../components/app';
import { ConfirmSheet, DateField } from '../components/inputs';
import { CrossFields } from '../components/LogBits';
import { buildCrossPost, postedPatch, postLog } from '../components/HubSync';
import { updatePostStats } from '../data/hub';
import { crossLoad } from '../training/load';
import { logPostId } from '../training/autopost';
import { exerciseSummary, sessionSummary } from '../training/strength-load';
import { dist, longDate, minutesText, parseYmd } from '../lib/format';

export default function LogEntryPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const { data, session, hasFlag, updateLog, removeLog, logSaved, dismissLogSaved } = useApp();
  const e = (data.profile.log ?? []).find((x) => x.id === id);
  const [date, setDate] = useState(e?.date ?? '');
  const [sport, setSport] = useState(e?.sport ?? 'Bike');
  const [minutes, setMinutes] = useState<number | undefined>(e?.minutes ?? (e?.durationS ? Math.round(e.durationS / 60) : undefined));
  const [rpe, setRpe] = useState(e?.rpe ?? 4);
  const [text, setText] = useState(e?.text ?? '');
  const [saved, setSaved] = useState(false);
  const [asking, setAsking] = useState(false);
  const [posting, setPosting] = useState<'busy' | 'failed'>();
  // Straight after saving (update 6, D1): this page says so itself, so the small "saved" message is not shown as well
  const fresh = params.get('saved') === '1';
  useEffect(() => { if (fresh && logSaved?.id === id) dismissLogSaved(); }, [fresh, logSaved, id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!e) return (
    <div className="stack-lg" style={{ maxWidth: 720 }}>
      <AppHeader title="Not found" back />
      <p className="muted">This entry is no longer in your log. It may have been deleted.</p>
    </div>
  );
  if (e.kind === 'hyrox' && e.hyrox) return <Navigate to={`/hyrox/session/${e.hyrox.id}`} replace />;
  const unit = data.profile.strength?.units ?? 'kg';
  const what = e.kind === 'note' ? 'note' : e.kind === 'strength' ? 'strength session' : (e.sport ?? 'session').toLowerCase();
  const del = () => { removeLog(e.id); nav('/history', { replace: true }); };
  const editable = e.kind === 'cross' || e.kind === 'note';
  const savedMinutes = e.minutes ?? (e.durationS ? Math.round(e.durationS / 60) : undefined);
  const changed = date !== e.date || text.trim() !== (e.text ?? '') || (e.kind === 'cross' && (sport !== e.sport || minutes !== savedMinutes || rpe !== (e.rpe ?? 4)));
  const ok = e.kind === 'note' ? text.trim().length > 0 : !!minutes;
  const save = () => {
    // A recorded time is exact; changing the minutes replaces it
    updateLog(e.id, { date, text: text.trim() || undefined, ...(e.kind === 'cross' ? { sport, minutes, rpe, durationS: minutes === Math.round((e.durationS ?? 0) / 60) ? e.durationS : undefined } : {}) });
    setSaved(true);
    // Its Hub post, if it has one, follows the change
    const pid = logPostId(e);
    if (pid && session?.user.id && e.kind === 'cross') {
      const p = buildCrossPost({ ...e, date, sport, minutes, rpe, durationS: minutes === Math.round((e.durationS ?? 0) / 60) ? e.durationS : undefined }, { uid: session.user.id, id: pid, visibility: 'followers' });
      void updatePostStats(pid, p.title, p.stats).catch(() => {});
    }
  };
  // ---- The Hub (update 6, D2): any session can be posted from here; nothing that came from Strava ever is ----
  const uid = session?.user.id;
  const hubOn = hasFlag('hub') && data.mode === 'real' && e.kind !== 'note';
  const joined = hubOn && !!uid && !!data.profile.consents?.hubSharing?.granted;
  const fromStrava = /^strava/i.test(e.importId ?? '');
  const postId = logPostId(e);
  const post = async () => {
    if (!uid) return;
    setPosting('busy');
    try { updateLog(e.id, postedPatch(e, await postLog(e, { uid, visibility: data.profile.hub?.audience ?? 'followers' }))); setPosting(undefined); }
    catch { setPosting('failed'); }
  };
  const mins = savedMinutes ?? 0;
  const done = () => nav(fresh ? '/record' : '/history');
  const title = e.kind === 'cross' ? e.sport ?? 'Cross-training' : e.kind === 'strength' ? e.strength?.title ?? 'Strength session' : 'Note';
  const sum = e.kind === 'strength' && e.strength?.exercises.length ? sessionSummary(e.strength.exercises) : undefined;
  return (
    <div className="stack-lg" style={{ maxWidth: 720 }}>
      {fresh && (
        <div className="saved-banner" role="status">
          <span className="row" style={{ gap: 8, minWidth: 0 }}><Check size={18} strokeWidth={2.5} aria-hidden="true" /><span className="label">{[`${title} saved`, mins ? minutesText(mins * 60) : '', e.kind === 'cross' && e.rpe ? `effort ${e.rpe}` : ''].filter(Boolean).join(' · ')}</span></span>
          <button type="button" className="saved-banner-btn" onClick={del}>Undo</button>
        </div>
      )}
      <AppHeader title={title} eyebrow={longDate(parseYmd(e.date))} back={!fresh} />
      {e.kind === 'cross' && (
        <section className="card stack-sm" aria-label="Summary">
          <dl className="stat-row">
            <div><dt className="caption">Time</dt><dd className="stat">{minutesText(Math.max(e.durationS ? 60 : 0, e.durationS ?? (e.minutes ?? 0) * 60))}</dd></div>
            {e.distanceM ? <div><dt className="caption">Distance</dt><dd className="stat">{dist(e.distanceM, data.profile.units)}</dd></div> : null}
            {e.avgHr ? <div><dt className="caption">Avg heart rate</dt><dd className="stat">{e.avgHr}</dd></div> : null}
            <div><dt className="caption">Load</dt><dd className="stat">{Math.round(crossLoad({ ...e, sport, minutes, rpe }))}</dd></div>
          </dl>
          <p className="caption">{e.importId ? 'Imported from your watch. ' : e.recorded ? 'Recorded in Ritmo. ' : ''}Counts toward fitness and fatigue, scaled by effort. It is not running distance.</p>
        </section>
      )}
      {e.kind === 'strength' && (
        <section className="card stack-sm" aria-label="Summary">
          <dl className="stat-row">
            <div><dt className="caption">Time</dt><dd className="stat">{minutesText((e.minutes ?? 0) * 60)}</dd></div>
            {sum?.volumeKg ? <div><dt className="caption">Volume</dt><dd className="stat">{Math.round(unit === 'lb' ? sum.volumeKg * 2.2046 : sum.volumeKg).toLocaleString('en-GB')} {unit}</dd></div> : null}
            {e.rpe ? <div><dt className="caption">Effort</dt><dd className="stat">{e.rpe}</dd></div> : null}
          </dl>
          {e.strength?.exercises.length ? (
            <ul className="list">
              {e.strength.exercises.map((x) => <li key={x.id} className="list-item row-between"><span className="label">{x.name}</span><span className="caption" style={{ textAlign: 'right' }}>{exerciseSummary(x.sets, unit).text}</span></li>)}
            </ul>
          ) : <p className="caption">Logged without exercises{e.sport ? ` (${e.sport.toLowerCase()})` : ''}.</p>}
          {e.strength?.notes && <p className="caption">{e.strength.notes}</p>}
        </section>
      )}
      {e.kind !== 'note' && (
        <div className="stack-sm">
          <div className="row" style={{ gap: 8 }}>
            {hubOn && !fromStrava && (postId
              ? <Link to="/hub?feed=you" className="btn" style={{ flex: 1 }}><Check size={18} aria-hidden="true" />On the Hub</Link>
              : joined
                ? <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={posting === 'busy'} onClick={post}>{posting === 'busy' ? 'Posting…' : 'Post to Hub'}</button>
                : <Link to="/hub" className="btn btn-primary" style={{ flex: 1 }}>Post to Hub</Link>)}
            <button type="button" className={`btn${hubOn && !fromStrava ? '' : ' btn-primary'}`} style={hubOn && !fromStrava ? undefined : { flex: 1 }} onClick={done}>Done</button>
          </div>
          {posting === 'failed' && <p className="caption" role="alert">Not posted: the Hub could not be reached. Try again in a moment.</p>}
          {hubOn && fromStrava && <p className="caption">Sessions from Strava are never posted to the Hub: Strava's rules keep them private to you.</p>}
        </div>
      )}
      {editable && (
        <section className="card stack" aria-labelledby="le-edit">
          <div className="row-between"><h2 id="le-edit" className="title">Edit</h2>{e.kind !== 'note' && <span className="caption">optional</span>}</div>
          <DateField id="le-date" label="Date" value={date} onChange={(d) => { setDate(d); setSaved(false); }} />
          {e.kind === 'cross' && <CrossFields idPrefix="le" sport={sport} setSport={(s) => { setSport(s); setSaved(false); }} minutes={minutes} setMinutes={(m) => { setMinutes(m); setSaved(false); }} rpe={rpe} setRpe={(r) => { setRpe(r); setSaved(false); }} />}
          <div className="field"><label htmlFor="le-text">{e.kind === 'note' ? 'Note' : 'Note (optional)'}</label><textarea id="le-text" className="input" rows={3} value={text} onChange={(ev) => { setText(ev.target.value); setSaved(false); }} /></div>
          {/* A dimmed button looked like one that should work (update 6, D1): there is a button only when there is something to save */}
          {changed && ok ? <button type="button" className="btn btn-primary btn-block" onClick={save}>Save changes</button>
            : <p className="caption" role="status" style={{ textAlign: 'center' }}>{changed ? (e.kind === 'note' ? 'Write something to save the note.' : 'Add the minutes to save.') : saved ? <><Check size={14} aria-hidden="true" /> Saved</> : 'No changes · nothing to save'}</p>}
        </section>
      )}
      <button type="button" className="btn btn-ghost btn-danger" onClick={() => setAsking(true)}>Delete</button>
      <ConfirmSheet open={asking} title={`Delete this ${what}?`} confirm="Delete" danger onClose={() => setAsking(false)} onConfirm={del}>
        {e.kind === 'note' ? 'The note is removed from your log.' : `It will no longer count toward your load.${postId ? ' Its Hub post is removed too.' : ''}`}
      </ConfirmSheet>
    </div>
  );
}
