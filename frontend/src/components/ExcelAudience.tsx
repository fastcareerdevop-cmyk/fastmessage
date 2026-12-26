import React, { useRef, useState } from 'react';
import { Check, Download, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../services/api';
import { matchHeadings, norm, type Column } from '../pages/ImportExcelPage';

export type ExcelFile = { uploadId: string; fileName: string; rows: number; notes: string[] };

interface Props {
  file: ExcelFile | null;
  active: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  // A new file, or null when it is removed.
  onFile: (file: ExcelFile | null) => void;
  onToggle: () => void;
}

const CHUNK = 300;
const loadColumns = async (): Promise<Column[]> => (await apiClient.get('/imports')).data.excelUpload.columns;

// The Upload Excel choice of Create Campaign: only the people in the chosen file get the campaign.
export const ExcelAudience: React.FC<Props> = ({ file, active, busy, setBusy, onFile, onToggle }) => {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState(0);

  const discard = (uploadId: string) => apiClient.delete(`/imports/excel_upload/uploads/${uploadId}`).catch(() => {});

  const upload = async (chosen?: File) => {
    if (!chosen || busy) return;
    setBusy(true);
    setProgress(0);
    const uploadId = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    let started = false;
    try {
      const columns = await loadColumns();
      const XLSX = await import('xlsx');
      const csv = /\.csv$/i.test(chosen.name);
      let book;
      try {
        book = XLSX.read(await chosen.arrayBuffer(), { raw: csv, codepage: csv ? 65001 : undefined });
      } catch {
        throw new Error('This file could not be read. Please choose an .xlsx, .xls or .csv file.');
      }
      // The heading row is the one, near the top of any sheet, that matches the most columns and has a mobile or email.
      const contact = columns.flatMap((c, n) => (c.key === 'mobile' || c.key === 'email' ? [n] : []));
      let best = { score: 0, sheet: '', row: 0, map: [] as number[] };
      const read = (name: string) => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, raw: true, defval: null, blankrows: true });
      for (const name of book.SheetNames) {
        read(name).slice(0, 15).forEach((cells, row) => {
          const map = matchHeadings({ columns }, Array.from(cells, norm));
          const score = contact.some((n) => map[n] >= 0) ? map.filter((i) => i >= 0).length : 0;
          if (score > best.score) best = { score, sheet: name, row, map };
        });
      }
      if (!best.score) throw new Error('No mobile or email heading found. The first row needs headings like Name, Mobile No, Email.');
      const all = read(best.sheet).slice(best.row + 1).map((cells) => best.map.map((i) => {
        const text = i < 0 || cells[i] === null || cells[i] === undefined ? '' : String(cells[i]).trim();
        return text ? text.slice(0, 10000) : null;
      })).filter((row) => row.some((v) => v !== null));
      const rows = all.filter((row) => contact.some((n) => row[n] !== null));
      if (!rows.length) throw new Error('No row in this file has a mobile number or email.');
      let added = 0;
      for (let i = 0; i < rows.length; i += CHUNK) {
        started = true;
        const { data } = await apiClient.post('/imports/excel_upload/rows', { uploadId, fileName: chosen.name, rows: rows.slice(i, i + CHUNK) });
        added += data.added;
        setProgress(Math.round((Math.min(rows.length, i + CHUNK) / rows.length) * 100));
      }
      const missing = columns.filter((c, n) => best.map[n] < 0 && ['name', 'mobile', 'email'].includes(c.key)).map((c) => c.label);
      if (file) void discard(file.uploadId);
      onFile({ uploadId, fileName: chosen.name, rows: added, notes: [
        ...(book.SheetNames.length > 1 ? [`Sheet used: ${best.sheet}.`] : []),
        ...(missing.length ? [`Not in the file: ${missing.join(', ')}.`] : []),
        ...(all.length > rows.length ? [`${all.length - rows.length} rows left out: no mobile or email.`] : []),
        ...(rows.length > added ? [`${rows.length - added} repeated rows counted once.`] : []),
      ] });
      toast.success(`${added} rows ready from ${chosen.name}`);
    } catch (err: any) {
      // Half a file must not become an audience.
      if (started) void discard(uploadId);
      toast.error(err?.response?.data?.message || (err?.isAxiosError ? 'The connection was lost. Upload the file again.' : err?.message) || 'Could not upload the file', { duration: 7000 });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const downloadFormat = async () => {
    try {
      const columns = await loadColumns();
      const XLSX = await import('xlsx');
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([columns.map((c) => c.label)]), 'Students');
      XLSX.writeFile(book, 'Campaign Excel format.xlsx');
    } catch { toast.error('Could not download the format'); }
  };

  const link = 'font-semibold text-indigo-700 underline disabled:opacity-50';
  return (
    <div className={`p-4 rounded-xl border-2 transition-all ${active ? 'border-indigo-600 bg-indigo-50/50 shadow-sm' : 'border-slate-200 bg-white'}`}>
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" aria-label="Excel file for this campaign" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
      <button type="button" disabled={busy} aria-pressed={active} onClick={() => (file ? onToggle() : input.current?.click())}
        className="w-full text-left flex items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="block font-bold text-sm text-slate-900">Upload Excel</span>
          <span className="block text-xs text-slate-500 mt-0.5 truncate">
            {busy ? `Uploading ${progress}%` : file ? `${file.fileName} · ${file.rows.toLocaleString('en-IN')} rows` : 'Send only to the people in your file'}
          </span>
        </span>
        <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-400'}`}>
          {file ? <Check size={14} /> : <Upload size={14} />}
        </span>
      </button>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {file ? (
          <>
            <button type="button" disabled={busy} className={link} onClick={() => input.current?.click()}>Change file</button>
            <button type="button" disabled={busy} className={link} onClick={() => { void discard(file.uploadId); onFile(null); }}>Remove</button>
          </>
        ) : (
          <button type="button" disabled={busy} className={`${link} inline-flex items-center gap-1`} onClick={() => void downloadFormat()}><Download size={12} /> Download format</button>
        )}
      </div>
      {file && file.notes.length > 0 && <p className="mt-2 text-xs text-amber-800">{file.notes.join(' ')}</p>}
    </div>
  );
};
