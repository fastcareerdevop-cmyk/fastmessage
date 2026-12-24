import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PagerProps {
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  onPage: (page: number) => void;
  onLimit: (limit: number) => void;
}

// 1 … 4 5 6 … 20: the first and last page, and the pages around the current one.
function pageList(page: number, last: number): (number | string)[] {
  const near = [1, page - 1, page, page + 1, last, ...(page <= 3 ? [2, 3, 4] : []), ...(page >= last - 2 ? [last - 1, last - 2, last - 3] : [])];
  const shown = [...new Set(near)].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b);
  return shown.flatMap((n, i) => (i && n - shown[i - 1] > 1 ? ['gap' + n, n] : [n]));
}

export const Pager: React.FC<PagerProps> = ({ page, totalPages, total, limit, onPage, onLimit }) => {
  const last = Math.max(1, totalPages);
  const from = total ? (page - 1) * limit + 1 : 0;
  const step = (to: number, label: string, icon: React.ReactNode) => (
    <button type="button" aria-label={label} title={label} disabled={to < 1 || to > last || to === page} onClick={() => onPage(to)}
      className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40">
      {icon}
    </button>
  );
  return (
    <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <div className="flex flex-wrap items-center gap-3">
        <span>Showing <b>{from.toLocaleString('en-IN')}</b> to <b>{Math.min(total, page * limit).toLocaleString('en-IN')}</b> of <b>{total.toLocaleString('en-IN')}</b></span>
        <label className="inline-flex items-center gap-2">
          Rows
          <select value={limit} onChange={(e) => onLimit(Number(e.target.value))} className="rounded-lg border border-slate-300 px-2 py-1.5 bg-white">
            {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <nav aria-label="Pages" className="flex flex-wrap items-center gap-1.5">
        {step(1, 'First page', <ChevronsLeft size={16} />)}
        {step(page - 1, 'Previous page', <ChevronLeft size={16} />)}
        {pageList(page, last).map((n) => typeof n === 'string' ? <span key={n} className="px-1">…</span> : (
          <button key={n} type="button" aria-current={n === page ? 'page' : undefined} onClick={() => n !== page && onPage(n)}
            className={`h-9 min-w-[36px] px-2 rounded-lg border font-semibold ${n === page ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}`}>
            {n}
          </button>
        ))}
        {step(page + 1, 'Next page', <ChevronRight size={16} />)}
        {step(last, 'Last page', <ChevronsRight size={16} />)}
      </nav>
    </div>
  );
};
