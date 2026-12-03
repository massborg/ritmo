// App-style inputs: bottom sheet, calendar date picker, time picker, stepper and choice chips.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';
import { addDays, DAY_SHORT, longDate, MONTHS_LONG, parseYmd, startOfWeek, ymd } from '../lib/format';

export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // The latest onClose, so a parent passing a new function on every render does not re-run the effect below: that
  // moved focus back to the first button after every keystroke (Find runners lost each letter after the first)
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeRef.current(); return; }
      // Tab stays inside the sheet (it is a modal dialog): from the last control back to the first, and the reverse
      const box = ref.current;
      if (e.key !== 'Tab' || !box) return;
      const active = document.activeElement as HTMLElement | null;
      // A sheet opened on top of this one keeps its own focus
      const other = active?.closest('.sheet');
      if (other && other !== box) return;
      const stops = [...box.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((el) => el.getClientRects().length > 0);
      if (!stops.length) return;
      const first = stops[0], last = stops[stops.length - 1];
      if (!active || !box.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    const t = setTimeout(() => { if (!ref.current?.contains(document.activeElement)) ref.current?.querySelector<HTMLElement>('[data-autofocus], button, input')?.focus(); }, 30);
    return () => { clearTimeout(t); document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; prev?.focus(); };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div ref={ref} className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="row-between" style={{ padding: '0 var(--s4)' }}>
          <h2 className="title">{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}><X size={22} strokeWidth={2} /></button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A yes or no question in the app's own sheet, in place of the browser's pop-up (update 6, D1) */
export function ConfirmSheet({ open, title, children, confirm, danger, onConfirm, onClose }: { open: boolean; title: string; children?: ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={title}
      footer={<div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} style={{ flex: 1 }} data-autofocus onClick={onConfirm}>{confirm}</button>
      </div>}>
      {children && <div className="muted">{children}</div>}
    </Sheet>
  );
}

/** A month calendar. Marks optional dates (e.g. sessions) with a dot. */
export function MonthCalendar({ value, onChange, min, marks }: { value?: string; onChange: (d: string) => void; min?: string; marks?: Set<string> }) {
  const [cursor, setCursor] = useState(() => (value ? parseYmd(value) : new Date()));
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const start = startOfWeek(first);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const today = ymd(new Date());
  return (
    <div className="stack-sm">
      <div className="row-between">
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}><ChevronLeft size={22} strokeWidth={2} /></button>
        <span className="label" aria-live="polite">{MONTHS_LONG[cursor.getMonth()]} {cursor.getFullYear()}</span>
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}><ChevronRight size={22} strokeWidth={2} /></button>
      </div>
      <div className="mcal" role="grid">
        {DAY_SHORT.map((d) => <span key={d} className="caption mcal-dow" aria-hidden="true">{d.slice(0, 1)}</span>)}
        {days.map((d) => {
          const k = ymd(d);
          const disabled = !!min && k < min;
          return (
            <button key={k} type="button" role="gridcell" disabled={disabled}
              className={`mcal-day${d.getMonth() !== cursor.getMonth() ? ' out' : ''}${k === today ? ' today' : ''}`}
              aria-selected={value === k} aria-label={longDate(d)} onClick={() => onChange(k)}>
              {d.getDate()}
              {marks?.has(k) && <span className="mcal-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DateField({ label, value, onChange, min, id }: { label: string; value: string; onChange: (d: string) => void; min?: string; id: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  return (
    <div className="field">
      <span className="label" id={`${id}-l`}>{label}</span>
      <button type="button" className="input pick" aria-labelledby={`${id}-l`} aria-haspopup="dialog" onClick={() => { setDraft(value); setOpen(true); }}>
        <CalendarDays size={20} strokeWidth={2} aria-hidden="true" />
        <span className={value ? '' : 'muted'}>{value ? longDate(parseYmd(value)) : 'Choose a date'}</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={label}
        footer={<button type="button" className="btn btn-primary btn-block" disabled={!draft} onClick={() => { onChange(draft); setOpen(false); }}>Done</button>}>
        <MonthCalendar value={draft} onChange={setDraft} min={min} />
        {draft && <p className="caption" style={{ textAlign: 'center' }}>{longDate(parseYmd(draft))} {parseYmd(draft).getFullYear()}</p>}
      </Sheet>
    </div>
  );
}

/** `decimal`: one decimal can be typed ("7.5") while the buttons still move by `step` */
export function Stepper({ label, value, onChange, min = 0, max = 999, step = 1, unit, id, placeholder, decimal }: { label: string; value?: number; onChange: (v: number | undefined) => void; min?: number; max?: number; step?: number; unit?: string; id: string; placeholder?: string; decimal?: boolean }) {
  const v = value ?? undefined;
  const dec = !!decimal || step % 1 !== 0;
  // While typing a decimal ("8."), keep the text as typed
  const [typed, setTyped] = useState<string>();
  const set = (n: number) => onChange(Math.min(max, Math.max(min, dec ? Math.round(n * 10) / 10 : n)));
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="stepper">
        <button type="button" className="icon-btn" aria-label={`Decrease ${label}`} onClick={() => set((v ?? (placeholder ? Number(placeholder) : min)) - step)}><Minus size={20} strokeWidth={2} /></button>
        <input id={id} inputMode={dec ? 'decimal' : 'numeric'} className="stepper-input" value={typed ?? v ?? ''} placeholder={placeholder}
          // A typed value is held to the same limits as the buttons once the field is left
          onBlur={() => { if (v != null) { const c = Math.min(max, Math.max(min, v)); if (c !== v) onChange(c); } setTyped(undefined); }}
          onChange={(e) => { const x = dec ? e.target.value.replace(',', '.').replace(/[^\d.]/g, '') : e.target.value.replace(/\D/g, ''); if (dec) setTyped(x); onChange(x === '' || x === '.' ? undefined : Number(x)); }} />
        {unit && <span className="caption">{unit}</span>}
        <button type="button" className="icon-btn" aria-label={`Increase ${label}`} onClick={() => set((v ?? (placeholder ? Number(placeholder) : min)) + step)}><Plus size={20} strokeWidth={2} /></button>
      </div>
    </div>
  );
}

// The typed time field (update 4, task 1) lives in TimeEntry: digits fill in from the right on the number keypad
export { DurationField } from './TimeEntry';

export function Chips<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; sub?: string }[]; onChange: (v: T) => void }) {
  return (
    <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="label" style={{ marginBottom: 6 }}>{label}</legend>
      <div className="row wrap">
        {options.map((o) => (
          <button type="button" key={String(o.value)} className="chip" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
            {o.label}{o.sub && <span className="caption" style={{ color: 'inherit', opacity: 0.75 }}>{o.sub}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** A sensible default start time: for today, now minus the run's length (rounded to 5 minutes); otherwise empty */
export function defaultStart(date: string, durationS?: number): string {
  if (date !== new Date().toISOString().slice(0, 10)) return '';
  const d = new Date(Date.now() - (durationS ?? 1800) * 1000);
  d.setMinutes(Math.floor(d.getMinutes() / 5) * 5);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "Start time": when the run began, so a run logged by hand later still shows its real time and matches the watch */
export function StartTimeField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>Start time</label>
      <input id={id} type="time" className="input" value={value} onChange={(e) => onChange(e.target.value)} />
      <p className="caption">When you started. If your watch syncs this run later, Ritmo keeps one copy with your answers.</p>
    </div>
  );
}
