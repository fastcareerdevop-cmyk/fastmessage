import React, { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { Pager } from '../components/Pager';
import { apiClient } from '../services/api';

type Reply = { text: string; button: boolean; at: string };
type Row = {
  id: string; studentName: string; mobile: string | null; course: string | null; city: string | null; deliveryStatus: string; errorMessage: string | null;
  sentAt: string | null; deliveredAt: string | null; seenAt: string | null; repliedAt: string | null; campaignId: string; campaignName: string; replies: Reply[];
};
type Report = {
  summary: Record<string, number>; rows: Row[]; total: number; page: number; totalPages: number;
  campaigns: { id: string; campaignName: string; createdAt: string }[]; webhookReady: boolean;
};
// The server reads Teleobi by itself; the page only starts it and shows how far it is.
type Sync = { running: boolean; phase: 'replies' | 'status' | 'done'; checked: number; total: number; updates: number; replies: number; waiting: boolean; problem: string; finishedAt: number };

const CARDS = [
  { key: 'sent', label: 'Sent', color: 'text-blue-700' },
  { key: 'delivered', label: 'Delivered', color: 'text-emerald-700' },
  { key: 'seen', label: 'Seen', color: 'text-cyan-700' },
  { key: 'replied', label: 'Replied', color: 'text-violet-700' },
  { key: 'failed', label: 'Failed', color: 'text-rose-700' },
];
const FILTERS = [
  ['', 'All messages'], ['sent', 'Sent'], ['delivered', 'Delivered'], ['seen', 'Seen'], ['not_seen', 'Sent but not seen'],
  ['replied', 'Replied'], ['not_replied', 'Sent but no reply'], ['failed', 'Failed'], ['waiting', 'Waiting to send'], ['skipped', 'Not sent (no consent or bad number)'],
];
const TABLES = [['', 'All tables'], ['order_list', 'Order List'], ['ca_data', 'CA Data'], ['download_data', 'Download Data'], ['excel_upload', 'Upload Excel']];
const DATES = [['', 'All dates'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['month', 'Last 30 days'], ['choose', 'Choose dates']];
// A day in Indian time, as YYYY-MM-DD.
const daysAgo = (n: number) => new Date(Date.now() + 330 * 60000 - n * 86400000).toISOString().slice(0, 10);
const range = (date: string, from: string, to: string) =>
  date === 'today' ? { from: daysAgo(0), to: daysAgo(0) } : date === 'yesterday' ? { from: daysAgo(1), to: daysAgo(1) }
    : date === 'week' ? { from: daysAgo(6), to: daysAgo(0) } : date === 'month' ? { from: daysAgo(29), to: daysAgo(0) }
    : date === 'choose' ? { from, to } : { from: '', to: '' };
const STATUS: Record<string, [string, string]> = {
  replied: ['Replied', 'bg-violet-50 text-violet-700 border-violet-200'],
  seen: ['Seen', 'bg-cyan-50 text-cyan-800 border-cyan-200'],
  delivered: ['Delivered', 'bg-emerald-50 text-emerald-700 border-emerald-200'],
  sent: ['Sent', 'bg-blue-50 text-blue-700 border-blue-200'],
  failed: ['Failed', 'bg-rose-50 text-rose-700 border-rose-200'],
  skipped: ['Not sent', 'bg-slate-100 text-slate-600 border-slate-200'],
  waiting: ['Waiting', 'bg-amber-50 text-amber-700 border-amber-200'],
};
const statusOf = (r: Row) => (r.repliedAt ? 'replied' : r.seenAt ? 'seen' : STATUS[r.deliveryStatus] ? r.deliveryStatus : 'waiting');
const time = (v: string | null) =>
  v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: '2-digit', hour: 'numeric', minute: '2-digit' }) : '-';
const num = (n = 0) => n.toLocaleString('en-IN');

export const MessageReportPage: React.FC = () => {
  const [query, setQuery] = useState({ campaignId: '', table: '', date: '', from: '', to: '', status: '', search: '', page: 1, limit: 10, tick: 0 });
  const [search, setSearch] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState<Sync | null>(null);
  const [problem, setProblem] = useState('');
  const [exporting, setExporting] = useState(false);
  const stop = useRef(false);
  const busy = useRef(false);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  const params = { campaignId: query.campaignId, table: query.table, ...range(query.date, query.from, query.to), status: query.status, search: query.search };
  useEffect(() => {
    let current = true;
    apiClient.get('/reports/messages', { params: { ...params, page: query.page, limit: query.limit } })
      .then((r) => { if (current) { setReport(r.data); setFailed(false); } })
      .catch(() => { if (current) { setFailed(true); toast.error('Could not load the report'); } });
    return () => { current = false; };
  }, [query]);
  useEffect(() => { stop.current = false; return () => { stop.current = true; }; }, []);

  const change = (next: Partial<typeof query>) => setQuery((q) => ({ ...q, page: 1, ...next }));
  const reload = () => setQuery((q) => ({ ...q, tick: q.tick + 1 }));

  // auto: the page does this by itself for the last 3 days, without messages. Closing the page does not stop the reading.
  const check = async (auto = false) => {
    if (busy.current) return;
    busy.current = true;
    setProblem('');
    try {
      let { data } = await apiClient.post<Sync>('/reports/messages/check', { campaignId: auto ? '' : query.campaignId, recent: auto });
      let shown = 0;
      let misses = 0;
      while (data.running && !stop.current) {
        setChecking(data);
        if (data.updates > shown) { shown = data.updates; reload(); }
        await new Promise((resolve) => setTimeout(resolve, 3000));
        try {
          data = (await apiClient.get<Sync>('/reports/messages/check')).data;
          misses = 0;
        } catch (error) { if (++misses >= 5) throw error; }
      }
      if (!stop.current) {
        setProblem(data.problem);
        setCheckedAt(new Date(data.finishedAt || Date.now()));
        if (!auto && !data.problem) toast.success(`Up to date: ${num(data.replies)} new replies, ${num(data.updates)} updates`);
      }
    } catch (error: any) {
      if (!stop.current) setProblem(error?.response?.data?.message || 'The connection was lost. Try again.');
    }
    if (!stop.current) { reload(); setChecking(null); }
    busy.current = false;
  };
  const stopCheck = () => { apiClient.post('/reports/messages/check', { stop: true }).catch(() => toast.error('Could not stop')); };
  // Fresh delivered, seen and reply details when the page opens, and every 3 minutes while it is being looked at.
  const latest = useRef(check);
  latest.current = check;
  useEffect(() => {
    void latest.current(true);
    const timer = setInterval(() => { if (!document.hidden) void latest.current(true); }, 180000);
    return () => clearInterval(timer);
  }, []);

  const downloadExcel = async () => {
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const rows: Row[] = [];
      for (let page = 1, pages = 1; page <= pages; page++) {
        const { data } = await apiClient.get<Report>('/reports/messages', { params: { ...params, page, limit: 1000 } });
        rows.push(...data.rows);
        pages = data.totalPages;
      }
      const sheet = XLSX.utils.json_to_sheet(rows.map((r) => ({
        Student: r.studentName, Mobile: r.mobile || '', Course: r.course || '', City: r.city || '', Campaign: r.campaignName, Status: STATUS[statusOf(r)][0],
        Sent: time(r.sentAt), Delivered: time(r.deliveredAt), Seen: time(r.seenAt), Replied: time(r.repliedAt),
        Reply: r.replies.map((x) => x.text).join(' | '), Problem: r.errorMessage || '',
      })));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, 'Message Report');
      XLSX.writeFile(book, 'Message Report.xlsx');
    } catch { toast.error('Could not make the Excel file'); }
    setExporting(false);
  };

  const s = report?.summary || {};
  const field = 'rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white max-w-full';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Message Report</h1>
          <p className="text-sm text-slate-500">See who got your WhatsApp messages, who saw them and who replied.</p>
          <p className="text-xs text-slate-500">{checking ? (checking.waiting ? 'Teleobi asked us to wait a moment. It goes on by itself.' : checking.phase === 'replies' ? `Looking for new replies... ${num(checking.replies)} found` : `Checking delivered and seen: ${num(checking.checked)} of ${num(checking.total)} students`) : checkedAt ? `Updated ${time(checkedAt.toISOString())}. Updates by itself every 3 minutes.` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={checking ? stopCheck : () => void check()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg">
            <RefreshCw size={16} className={checking ? 'animate-spin' : ''} />
            {checking ? 'Stop' : 'Get latest from Teleobi'}
          </button>
          <button type="button" onClick={downloadExcel} disabled={exporting || !report?.total}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60">
            <Download size={16} /> {exporting ? 'Preparing...' : 'Download Excel'}
          </button>
        </div>
      </div>

      {problem && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{problem}</p>}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        {CARDS.map((c) => (
          <button key={c.key} type="button" aria-pressed={query.status === c.key} onClick={() => change({ status: query.status === c.key ? '' : c.key })}
            className={`text-left bg-white rounded-xl border p-4 shadow-sm hover:border-indigo-400 ${query.status === c.key ? 'border-indigo-600 ring-2 ring-indigo-100' : 'border-slate-200'}`}>
            <span className="block text-sm font-semibold text-slate-600">{c.label}</span>
            <span className={`block mt-1 text-2xl font-bold ${c.color}`}>{report ? num(s[c.key]) : '-'}</span>
            <span className="block mt-0.5 text-xs text-slate-500">
              {!report ? '' : c.key === 'sent' ? `to ${num(s.students)} students` : c.key === 'failed' ? `${num(s.waiting)} waiting, ${num(s.skipped)} not sent` : `${s.sent ? Math.round((s[c.key] / s.sent) * 100) : 0}% of sent`}
            </span>
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <form onSubmit={(e) => { e.preventDefault(); change({ search: search.trim() }); }} className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-200">
          <select aria-label="Campaign" value={query.campaignId} onChange={(e) => change({ campaignId: e.target.value })} className={field}>
            <option value="">All WhatsApp campaigns</option>
            {report?.campaigns.map((c) => <option key={c.id} value={c.id}>{c.campaignName} ({new Date(c.createdAt).toLocaleDateString('en-IN')})</option>)}
          </select>
          <select aria-label="Table" value={query.table} onChange={(e) => change({ table: e.target.value })} className={field}>
            {TABLES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select aria-label="Sent date" value={query.date} className={field}
            onChange={(e) => change({ date: e.target.value, ...(e.target.value === 'choose' ? { from: daysAgo(0), to: daysAgo(0) } : {}) })}>
            {DATES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          {query.date === 'choose' && (['from', 'to'] as const).map((end) => (
            <label key={end} className="inline-flex items-center gap-2 text-sm text-slate-600">
              {end === 'from' ? 'From' : 'To'}
              <input type="date" value={query[end]} max={daysAgo(0)} onChange={(e) => change({ [end]: e.target.value })} className={field} />
            </label>
          ))}
          <select aria-label="Status" value={query.status} onChange={(e) => change({ status: e.target.value })} className={field}>
            {FILTERS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <div className="relative flex-1 min-w-[200px]">
            <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, mobile, course, city..." className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300" />
          </div>
          <button type="submit" className="px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800">Search</button>
        </form>
        {!report ? (
          <p className="py-12 text-center text-sm text-slate-500">
            {failed ? <button type="button" onClick={reload} className="font-semibold text-indigo-700 underline">Try again</button> : 'Loading report...'}
          </p>
        ) : report.rows.length === 0 ? (
          <p className="py-12 px-4 text-center text-sm text-slate-500">{s.total || query.table || query.date || query.campaignId ? 'No messages match these filters.' : 'No WhatsApp messages yet. They appear here after you send a campaign.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  {['Student', 'Mobile', 'Campaign', 'Status', 'Sent', 'Delivered', 'Seen', 'Reply'].map((h) => <th key={h} className="py-3 px-4 whitespace-nowrap">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rows.map((r) => {
                  const [label, style] = STATUS[statusOf(r)];
                  return (
                    <tr key={r.id} className="align-top hover:bg-slate-50">
                      <td className="py-3 px-4"><span className="font-semibold text-slate-900">{r.studentName}</span>
                        <span className="block text-xs text-slate-500">{[r.course, r.city].filter(Boolean).join(', ')}</span></td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-700">{r.mobile || '-'}</td>
                      <td className="py-3 px-4 text-slate-700 max-w-[200px]">{r.campaignName}</td>
                      <td className="py-3 px-4"><span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap ${style}`}>{label}</span>
                        {r.errorMessage && <span className="block mt-1 text-xs text-rose-700 max-w-[220px]">{r.errorMessage}</span>}</td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600">{time(r.sentAt)}</td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600">{time(r.deliveredAt)}</td>
                      <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600">{time(r.seenAt)}</td>
                      <td className="py-3 px-4 min-w-[200px] max-w-[320px] text-slate-700">
                        {r.replies.length === 0 ? '-' : (
                          <ul className="space-y-1.5">
                            {r.replies.map((x, i) => (
                              <li key={i} className="break-words">{x.button ? `Tapped "${x.text}"` : x.text}
                                <span className="block text-xs text-slate-500">{time(x.at)}</span></li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {report && report.total > 0 && (
          <Pager page={query.page} totalPages={report.totalPages} total={report.total} limit={query.limit}
            onPage={(page) => setQuery((q) => ({ ...q, page }))} onLimit={(limit) => change({ limit })} />
        )}
      </div>
      <p className="text-xs text-slate-500">
        If someone has turned off read receipts in WhatsApp, they show as Delivered until they reply.
      </p>
    </div>
  );
};
