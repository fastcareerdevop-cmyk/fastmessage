import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Search, Undo2, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../services/api';

type Column = { key: string; label: string; type: 'text' | 'number' | 'date'; aliases: string[] };
type Table = { key: string; label: string; columns: Column[] };
type Value = string | number | null;
type Parsed = {
  fileName: string; sheet: string; sheets: string[]; rows: Value[][];
  missing: string[]; ignored: string[]; problems: string[]; problemCount: number; betterTable?: Table;
};
type Result = { table: string; uploadId: string; fileName: string; added: number; duplicates: number; updated: number; total: number; error?: string };

const CHUNK = 300;
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Which file column holds each table column; an exact heading wins over an alias.
function matchHeadings(table: Table, headings: string[]) {
  const used = new Set<number>();
  const pick = (names: string[]) => {
    const i = headings.findIndex((h, n) => h !== '' && !used.has(n) && names.includes(h));
    if (i >= 0) used.add(i);
    return i;
  };
  const found = table.columns.map((c) => pick([norm(c.label)]));
  return found.map((i, n) => (i >= 0 ? i : pick(table.columns[n].aliases.map(norm))));
}

function toIsoDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && y < 2200 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

// Text dates are read the Indian way: day first.
function parseDateText(text: string): string | null {
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\D.*)?$/);
  if (m) return toIsoDate(+m[1], +m[2], +m[3]);
  m = text.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?:\D.*)?$/);
  if (m) return toIsoDate(+m[3], +m[2], +m[1]);
  m = text.match(/^(\d{1,2})[-/. ]*([a-z]{3})[a-z]*[-/., ]*(\d{4}|\d{2})(?:\D.*)?$/i);
  return m ? toIsoDate(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]) : null;
}

export const ImportExcelPage: React.FC = () => {
  const [tables, setTables] = useState<Table[]>([]);
  const [active, setActive] = useState('');
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ search: '', page: 1, tick: 0 });
  const [list, setList] = useState<{ rows: any[]; total: number; totalPages: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const workbook = useRef<{ book: any; fileName: string } | null>(null);

  const table = tables.find((t) => t.key === active);
  const busy = progress !== null || reading;

  useEffect(() => {
    apiClient.get('/imports').then((r) => { setTables(r.data.tables); setActive(r.data.tables[0].key); })
      .catch(() => toast.error('Could not load the tables'));
  }, []);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setList(null);
    apiClient.get('/imports/' + active, { params: { search: query.search, page: query.page } })
      .then((r) => { if (current) setList(r.data); })
      .catch(() => { if (current) { setList({ rows: [], total: 0, totalPages: 1 }); toast.error('Could not load the saved rows'); } });
    return () => { current = false; };
  }, [active, query]);

  // Leaving during an upload would store only part of the file.
  useEffect(() => {
    if (progress === null) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [progress]);

  const readSheet = async (target: Table, sheetName?: string) => {
    if (!workbook.current) return;
    const XLSX = await import('xlsx');
    const { book, fileName } = workbook.current;
    const sheets: string[] = book.SheetNames;
    const headingsAt = (sheet: any, r: number, range: any) =>
      Array.from({ length: range.e.c - range.s.c + 1 }, (_, i) => norm(sheet[XLSX.utils.encode_cell({ r, c: range.s.c + i })]?.v));
    // The heading row is the one, near the top, that matches the most columns.
    const locate = (name: string, t: Table) => {
      const sheet = book.Sheets[name];
      if (!sheet?.['!ref']) return { score: 0, row: 0, map: [] as number[], range: null as any };
      const range = XLSX.utils.decode_range(sheet['!ref']);
      let best = { score: 0, row: range.s.r, map: [] as number[], range };
      for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 14); r++) {
        const map = matchHeadings(t, headingsAt(sheet, r, range));
        const score = map.filter((i) => i >= 0).length;
        if (score > best.score) best = { score, row: r, map, range };
      }
      return best;
    };
    const name = sheetName ?? sheets.reduce((a, b) => (locate(b, target).score > locate(a, target).score ? b : a));
    const spot = locate(name, target);
    if (spot.score < 3) {
      setParsed(null);
      toast.error(`No ${target.label} headings found in "${name}". The first row should have headings like ${target.columns.slice(0, 4).map((c) => c.label).join(', ')}.`, { duration: 8000 });
      return;
    }
    const sheet = book.Sheets[name];
    const cellAt = (r: number, i: number) => sheet[XLSX.utils.encode_cell({ r, c: spot.range.s.c + i })];
    const problems: string[] = [];
    let problemCount = 0;
    const rows: Value[][] = [];
    for (let r = spot.row + 1; r <= spot.range.e.r; r++) {
      const row = target.columns.map((col, n): Value => {
        const cell = spot.map[n] >= 0 ? cellAt(r, spot.map[n]) : undefined;
        if (!cell || cell.v === undefined || cell.v === null || cell.t === 'e') return null;
        const isDate = cell.t === 'n' && XLSX.SSF.is_date(cell.z || '');
        const text = (cell.t === 'n' && !isDate ? String(cell.v) : String(cell.w ?? cell.v)).trim();
        if (!text) return null;
        if (col.type === 'text') return text.slice(0, 10000);
        let value: Value = null;
        if (col.type === 'number') {
          const n = Number(text.replace(/,/g, ''));
          if (Number.isInteger(n) && Math.abs(n) < 2147483648) value = n;
        } else if (cell.t === 'n') {
          const d = XLSX.SSF.parse_date_code(cell.v, { date1904: !!book.Workbook?.WBProps?.date1904 });
          if (d) value = toIsoDate(d.y, d.m, d.d);
        } else value = parseDateText(text);
        if (value === null) {
          problemCount++;
          if (problems.length < 5) problems.push(`Row ${r + 1}, ${col.label}: "${text.slice(0, 40)}"`);
        }
        return value;
      });
      // A row with only a serial number is an empty row.
      if (row.some((v, n) => v !== null && target.columns[n].type !== 'number')) rows.push(row);
    }
    const share = (t: Table) => locate(name, t).score / t.columns.length;
    const best = tables.reduce((a, b) => (share(b) > share(a) ? b : a), target);
    const mapped = new Set(spot.map);
    setParsed({
      fileName, sheet: name, sheets, rows, problems, problemCount,
      missing: target.columns.filter((_, n) => spot.map[n] < 0).map((c) => c.label),
      ignored: headingsAt(sheet, spot.row, spot.range).map((h, i) => (h && !mapped.has(i) ? String(cellAt(spot.row, i).v).trim() : '')).filter(Boolean),
      betterTable: best.key !== target.key ? best : undefined,
    });
  };

  const openFile = async (file?: File) => {
    if (!file || !table || busy) return;
    setReading(true);
    setResult(null);
    setParsed(null);
    try {
      const XLSX = await import('xlsx');
      const csv = /\.csv$/i.test(file.name);
      // raw keeps CSV text as typed, so 05/03/2026 is not read as an American date.
      const book = XLSX.read(await file.arrayBuffer(), { cellNF: true, raw: csv, codepage: csv ? 65001 : undefined });
      workbook.current = { book, fileName: file.name };
      await readSheet(table);
    } catch {
      toast.error('This file could not be read. Please choose an .xlsx, .xls or .csv file.');
    } finally {
      setReading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const switchTable = (t: Table, keepFile = false) => {
    setActive(t.key);
    setSearch('');
    setQuery((q) => ({ search: '', page: 1, tick: q.tick + 1 }));
    setResult(null);
    // The old preview has the other table's columns, so clear it first.
    setParsed(null);
    if (keepFile) void readSheet(t, parsed?.sheet);
    else workbook.current = null;
  };

  const startImport = async () => {
    if (!table || !parsed) return;
    const { rows, fileName } = parsed;
    const out: Result = {
      table: table.key, uploadId: `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, fileName, added: 0, duplicates: 0, updated: 0, total: rows.length };
    setProgress(0);
    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const { data } = await apiClient.post(`/imports/${table.key}/rows`, { uploadId: out.uploadId, fileName, rows: rows.slice(i, i + CHUNK) });
        out.added += data.added;
        out.duplicates += data.duplicates;
        out.updated += data.updated ?? 0;
        setProgress(Math.round((Math.min(rows.length, i + CHUNK) / rows.length) * 100));
      }
      toast.success(`${out.added} rows saved in ${table.label}`);
    } catch (err: any) {
      out.error = err?.response?.data?.message || 'The connection was lost';
      toast.error('The upload stopped before the end');
    }
    setProgress(null);
    setParsed(null);
    setResult(out);
    setSearch('');
    setQuery((q) => ({ search: '', page: 1, tick: q.tick + 1 }));
  };

  const undo = async () => {
    if (!result || !window.confirm(`Remove the ${result.added} rows added from ${result.fileName}?`)) return;
    try {
      const { data } = await apiClient.delete(`/imports/${result.table}/uploads/${result.uploadId}`);
      toast.success(`${data.removed} rows removed`);
      setResult(null);
      setQuery((q) => ({ ...q, page: 1, tick: q.tick + 1 }));
    } catch { toast.error('Could not undo this upload'); }
  };

  const downloadSample = async () => {
    if (!table) return;
    const XLSX = await import('xlsx');
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([table.columns.map((c) => c.label)]), table.label);
    XLSX.writeFile(book, `${table.label} format.xlsx`);
  };

  const show = (v: Value, type: string) => (v === null || v === undefined ? '-' : type === 'date' ? String(v).split('-').reverse().join('/') : v);
  const grid = (cols: Column[], rows: { id: React.Key; values: Value[] }[]) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
            {cols.map((c) => <th key={c.key} className="py-3 px-4 whitespace-nowrap">{c.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-slate-50">
              {r.values.map((v, n) => (
                <td key={cols[n].key} title={String(v ?? '')} className="py-2.5 px-4 whitespace-nowrap max-w-[260px] truncate text-slate-700">{show(v, cols[n].type)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (!table) return <div className="py-12 text-center text-sm text-slate-500">Loading...</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Import Excel</h1>
          <p className="text-sm text-slate-500">Choose a table, then upload an Excel file to save its rows in that table.</p>
          <p className="text-sm text-slate-500">Write Yes under "Do not send" and that person gets no WhatsApp or email campaign. To change saved rows, upload the same rows again with Yes or No.</p>
        </div>
        <button type="button" onClick={downloadSample} className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50">
          <Download size={16} /> Download {table.label} format
        </button>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {tables.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={t.key === active} disabled={busy} onClick={() => switchTable(t)}
            className={`px-4 py-2 text-sm font-semibold rounded-lg border disabled:opacity-60 ${t.key === active ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {!parsed && (
        <label
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void openFile(e.dataTransfer.files[0]); }}
          className={`block cursor-pointer rounded-xl border-2 border-dashed p-10 text-center focus-within:border-indigo-500 ${dragging ? 'border-indigo-500 bg-indigo-50' : 'border-slate-300 bg-white hover:border-indigo-400'}`}>
          <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" className="sr-only" disabled={busy} onChange={(e) => void openFile(e.target.files?.[0])} />
          <Upload size={28} className="mx-auto mb-3 text-indigo-600" />
          <span className="block text-sm font-semibold text-slate-900">{reading ? 'Reading the file...' : `Upload Excel for ${table.label}`}</span>
          <span className="block mt-1 text-xs text-slate-500">Click to choose or drop a file here (.xlsx, .xls or .csv)</span>
        </label>
      )}

      {parsed && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
            <div className="flex items-center gap-3 min-w-0">
              <FileSpreadsheet size={22} className="text-emerald-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">{parsed.fileName}</p>
                <p className="text-xs text-slate-500">{parsed.rows.length.toLocaleString('en-IN')} rows for {table.label}</p>
              </div>
              {parsed.sheets.length > 1 && (
                <select aria-label="Sheet" value={parsed.sheet} disabled={busy} onChange={(e) => void readSheet(table, e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                  {parsed.sheets.map((s) => <option key={s}>{s}</option>)}
                </select>
              )}
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => setParsed(null)} className="px-4 py-2 text-sm font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60">Cancel</button>
              <button type="button" disabled={busy || !parsed.rows.length} onClick={startImport} className="px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-60">
                {progress === null ? `Save ${parsed.rows.length.toLocaleString('en-IN')} rows` : `Saving ${progress}%`}
              </button>
            </div>
          </div>
          {progress !== null && <div className="h-1.5 bg-slate-100"><div className="h-full bg-indigo-600" style={{ width: progress + '%' }} /></div>}
          {(parsed.betterTable || parsed.missing.length > 0 || parsed.ignored.length > 0 || parsed.problemCount > 0) && (
            <div className="p-4 space-y-1.5 text-sm text-amber-900 bg-amber-50 border-b border-amber-200">
              {parsed.betterTable && (
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <AlertTriangle size={16} /> This file looks like {parsed.betterTable.label}, not {table.label}.
                  <button type="button" disabled={busy} onClick={() => switchTable(parsed.betterTable!, true)} className="underline">Use {parsed.betterTable.label}</button>
                </p>
              )}
              {parsed.missing.length > 0 && <p>Not in the file, will stay empty: {parsed.missing.join(', ')}</p>}
              {parsed.ignored.length > 0 && <p>Not in this table, will be ignored: {parsed.ignored.join(', ')}</p>}
              {parsed.problemCount > 0 && <p>{parsed.problemCount} dates or numbers could not be read and will stay empty. {parsed.problems.join('; ')}</p>}
            </div>
          )}
          <p className="px-4 pt-3 pb-2 text-xs font-semibold text-slate-500">First {Math.min(5, parsed.rows.length)} rows. Check them before saving.</p>
          {grid(table.columns, parsed.rows.slice(0, 5).map((values, id) => ({ id, values })))}
        </div>
      )}

      {result && (
        <div className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 text-sm ${result.error ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
          <div className="flex items-start gap-2">
            {result.error ? <AlertTriangle size={18} className="shrink-0" /> : <CheckCircle2 size={18} className="shrink-0" />}
            <div>
              <p className="font-semibold">{result.added.toLocaleString('en-IN')} new rows saved from {result.fileName}</p>
              {result.duplicates > 0 && <p>Skipped because already saved: {result.duplicates.toLocaleString('en-IN')}</p>}
              {result.updated > 0 && <p>"Do not send" changed on {result.updated.toLocaleString('en-IN')} saved rows</p>}
              {result.error && <p>Stopped after {result.added + result.duplicates} of {result.total} rows: {result.error}. Upload the same file again to save the rest.</p>}
            </div>
          </div>
          {result.added > 0 && (
            <button type="button" onClick={undo} className="inline-flex items-center gap-1.5 px-3 py-2 font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"><Undo2 size={15} /> Undo upload</button>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <form onSubmit={(e) => { e.preventDefault(); setQuery((q) => ({ search: search.trim(), page: 1, tick: q.tick + 1 })); }} className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900 mr-auto">Saved in {table.label}{list ? ` (${list.total.toLocaleString('en-IN')})` : ''}</h2>
          <div className="relative w-full sm:w-72">
            <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, mobile, city..." className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300" />
          </div>
          <button type="submit" className="px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800">Search</button>
        </form>
        {!list ? <p className="py-12 text-center text-sm text-slate-500">Loading rows...</p>
          : list.rows.length === 0 ? <p className="py-12 text-center text-sm text-slate-500">{query.search ? 'No rows match your search.' : `No rows yet. Upload an Excel file to fill ${table.label}.`}</p>
          : grid(table.columns, list.rows.map((r) => ({ id: r.id, values: table.columns.map((c) => r[c.key]) })))}
        {list && list.totalPages > 1 && (
          <div className="p-4 flex items-center justify-end gap-3 border-t border-slate-200 text-sm text-slate-600">
            <button type="button" aria-label="Previous page" disabled={query.page <= 1} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))} className="p-2 rounded-lg border border-slate-300 disabled:opacity-40"><ChevronLeft size={16} /></button>
            Page {query.page} of {list.totalPages}
            <button type="button" aria-label="Next page" disabled={query.page >= list.totalPages} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))} className="p-2 rounded-lg border border-slate-300 disabled:opacity-40"><ChevronRight size={16} /></button>
          </div>
        )}
      </div>
    </div>
  );
};
