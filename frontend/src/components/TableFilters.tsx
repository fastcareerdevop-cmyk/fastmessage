import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Filter, RotateCcw, X } from 'lucide-react';
import { campaignApi } from '../services/api';
import type { AudienceSourceKey, ColumnFilter, TableFields, TableFilters as Filters } from '../types/campaign';

const box = 'w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white';
const isSet = (f?: ColumnFilter) =>
  !!f && (!!f.values?.length || !!f.text?.trim() || (f.from ?? '') !== '' || (f.to ?? '') !== '');

// Only the filled filters, as the server expects them.
function filled(filters: Filters, tables: TableFields[]): Filters {
  return Object.fromEntries(tables.map((t) => [
    t.key,
    Object.fromEntries(Object.entries(filters[t.key] ?? {}).filter(([, f]) => isSet(f)).map(([key, f]) => [
      key, Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== undefined)),
    ])),
  ]));
}

const ChoiceFilter: React.FC<{ label: string; options: string[]; inData?: number; chosen: string[]; onChange: (v: string[]) => void }> =
  ({ label, options, inData, chosen, onChange }) => {
    const [open, setOpen] = useState(false);
    const [find, setFind] = useState('');
    const root = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!open) return;
      const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
      const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
      document.addEventListener('mousedown', away);
      document.addEventListener('keydown', esc);
      return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
    }, [open]);
    // Near the bottom of the panel the list would open out of sight.
    const list = useRef<HTMLDivElement>(null);
    useEffect(() => { if (open) list.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
    const match = (o: string) => o.toLowerCase().includes(find.trim().toLowerCase());
    const groups = inData === undefined
      ? [{ title: '', shown: options.filter(match) }]
      : [{ title: 'In your data', shown: options.slice(0, inData).filter(match) }, { title: 'All India', shown: options.slice(inData).filter(match) }];
    return (
      <div className="relative" ref={root}>
        <button type="button" aria-label={label} aria-expanded={open} disabled={!options.length} onClick={() => setOpen(!open)}
          className={`${box} flex items-center justify-between gap-2 text-left disabled:bg-slate-50 disabled:text-slate-400`}>
          <span className="truncate">{!options.length ? 'No data' : chosen.length ? chosen.join(', ') : 'All'}</span>
          <ChevronDown size={14} className="shrink-0" />
        </button>
        {open && (
          <div ref={list} className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg p-2">
            {options.length > 8 && (
              <input autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" autoComplete="off"
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                className="w-full rounded border border-slate-300 px-2 py-1 text-xs mb-1" />
            )}
            <div className="max-h-48 overflow-y-auto">
              {groups.map((g) => !!g.shown.length && (
                <div key={g.title}>
                  {g.title && <p className="px-2 pt-1 text-[11px] font-semibold text-slate-500">{g.title}</p>}
                  {g.shown.map((o) => (
                <label key={o} className="flex items-start gap-2 px-2 py-1 text-xs hover:bg-slate-50 rounded cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={chosen.includes(o)}
                    onChange={() => onChange(chosen.includes(o) ? chosen.filter((v) => v !== o) : [...chosen, o])} />
                  <span className="break-words min-w-0">{o}</span>
                </label>
                  ))}
                </div>
              ))}
              {groups.every((g) => !g.shown.length) && <p className="px-2 py-1 text-xs text-slate-500">Not found</p>}
            </div>
          </div>
        )}
      </div>
    );
  };

interface Props {
  sources: AudienceSourceKey[];
  uploadId?: string;
  applied: Filters | null;
  // False until Apply Filters is pressed, which is needed even with no filter set.
  isApplied: boolean;
  onApply: (filters: Filters) => void;
  onClear: () => void;
  children?: React.ReactNode;
}

const shown = (f: ColumnFilter, isDate: boolean) => {
  const day = (v: string | number) => (isDate ? String(v).split('-').reverse().join('/') : String(v));
  const from = (f.from ?? '') !== '' && day(f.from!);
  const to = (f.to ?? '') !== '' && day(f.to!);
  return f.values?.length ? f.values.join(', ') : f.text?.trim() || (from && to ? `${from} to ${to}` : from ? `from ${from}` : `up to ${to}`);
};

// A Filters button that opens a side panel with one filter for every column of the chosen tables.
// Choices made in the panel count only once Apply Filters is pressed; closing it leaves the list as it was.
export const TableFilters: React.FC<Props> = ({ sources, uploadId, applied, isApplied, onApply, onClear, children }) => {
  const [tables, setTables] = useState<TableFields[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Filters>(applied ?? {});
  const opener = useRef<HTMLButtonElement>(null);

  const load = () => {
    setFailed(false);
    campaignApi.getTableFields(sources, uploadId).then(setTables).catch(() => setFailed(true));
  };
  useEffect(load, []);

  // The page behind the panel stays still.
  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  const show = () => { setDraft(applied ?? {}); setOpen(true); };
  const close = () => { setOpen(false); opener.current?.focus(); };
  const set = (table: AudienceSourceKey, column: string, change: ColumnFilter) =>
    setDraft({ ...draft, [table]: { ...draft[table], [column]: { ...draft[table]?.[column], ...change } } });

  const active = !isApplied ? [] : (tables ?? []).flatMap((t) => t.fields.filter((f) => isSet(applied?.[t.key]?.[f.key]))
    .map((f) => ({ key: `${t.key}.${f.key}`, text: `${sources.length > 1 ? `${t.label} · ` : ''}${f.label}: ${shown(applied![t.key]![f.key], f.kind === 'date')}` })));

  return (
    <div>
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button ref={opener} type="button" onClick={show} aria-haspopup="dialog" aria-expanded={open}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm">
            <Filter size={16} /> Filters
            {!!active.length && <span className="px-2 py-0.5 rounded-full bg-white text-indigo-700 text-xs font-bold">{active.length}</span>}
          </button>
          {children}
        </div>
        {isApplied && (active.length ? (
          <div className="flex flex-wrap gap-2">
            {active.map((a) => <span key={a.key} className="max-w-full truncate px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-xs font-medium text-indigo-800">{a.text}</span>)}
          </div>
        ) : <p className="text-xs text-slate-500">No filter set: everyone in the chosen lists is included.</p>)}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-slate-900/50" onClick={close} />
          <form role="dialog" aria-modal="true" aria-label="Filters"
            onSubmit={(e) => { e.preventDefault(); if (tables) { onApply(filled(draft, tables)); close(); } }}
            onKeyDown={(e) => {
              // With a list of choices open, Escape closes only that list.
              if (e.key === 'Escape' && !e.currentTarget.querySelector('[aria-expanded="true"]')) close();
            }}
            className="relative w-full max-w-xl h-full bg-white shadow-2xl flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Filter size={18} className="text-indigo-600" />
                <h3 className="text-base font-bold text-slate-900">Filters</h3>
              </div>
              <button type="button" autoFocus aria-label="Close filters" onClick={close} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"><X size={18} /></button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {failed ? (
            <p className="text-sm text-rose-700">Could not load the table columns.{' '}
              <button type="button" onClick={load} className="underline font-semibold">Try again</button></p>
          ) : !tables ? <p className="text-sm text-slate-500">Loading table columns...</p> : tables.map((t) => {
            const count = Object.values(draft[t.key] ?? {}).filter(isSet).length;
            return (
              <section key={t.key} aria-label={t.label} className="border-t border-slate-100 pt-4 first-of-type:border-0 first-of-type:pt-0">
                <h4 className="text-sm font-bold text-slate-900">{t.label}</h4>
                <p className="text-xs text-slate-500 mb-3">
                  {count ? `${count} ${count === 1 ? 'filter' : 'filters'} set. A row must match all of them.` : `No filter set: everyone in ${t.label} will be included.`}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {t.fields.map((f) => {
                    const v = draft[t.key]?.[f.key] ?? {};
                    return (
                      <div key={f.key} className="min-w-0">
                        <span className="block text-xs font-semibold text-slate-700 mb-1">{f.label}</span>
                        {f.kind === 'choice' ? (
                          <ChoiceFilter label={f.label} options={f.values} inData={f.inData} chosen={v.values ?? []} onChange={(values) => set(t.key, f.key, { values })} />
                        ) : f.kind === 'text' ? (
                          <input type="text" aria-label={f.label} value={v.text ?? ''} maxLength={200} placeholder="Type to search" autoComplete="off"
                            name={`filter-${t.key}-${f.key}`} onChange={(e) => set(t.key, f.key, { text: e.target.value })} className={box} />
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            {(['from', 'to'] as const).map((end) => (
                              <label key={end} className="flex items-center gap-2 text-xs text-slate-500">
                                <span className="w-8 shrink-0">{end === 'from' ? 'From' : 'To'}</span>
                                <input type={f.kind} step={1} aria-label={`${f.label} ${end}`} value={v[end] ?? ''}
                                  onChange={(e) => set(t.key, f.key, { [end]: f.kind === 'number' && e.target.value !== '' ? Math.trunc(Number(e.target.value)) : e.target.value })}
                                  className={box} />
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
            </div>

            <div className="flex items-center justify-between gap-3 px-5 py-4 border-t border-slate-200">
              <button type="button" onClick={() => { setDraft({}); onClear(); }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg">
                <RotateCcw size={16} /> Clear All
              </button>
              <button type="submit" disabled={!tables}
                className="inline-flex items-center gap-1.5 px-6 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm disabled:opacity-50">
                <Filter size={16} /> Apply Filters
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
