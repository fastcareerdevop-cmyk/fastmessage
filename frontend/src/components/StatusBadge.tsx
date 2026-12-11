import React from 'react';

const STATUS_STYLES: Record<string, string> = {
  Approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Enrolled: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Booked: 'bg-emerald-50 text-emerald-700 border-emerald-200',

  sent: 'bg-blue-50 text-blue-700 border-blue-200',
  Running: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Queued: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Scheduled: 'bg-violet-50 text-violet-700 border-violet-200',

  Pending: 'bg-amber-50 text-amber-700 border-amber-200',
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  Paused: 'bg-amber-50 text-amber-700 border-amber-200',
  Draft: 'bg-slate-100 text-slate-700 border-slate-200',
  'Completed with Errors': 'bg-amber-50 text-amber-700 border-amber-200',

  Failed: 'bg-rose-50 text-rose-700 border-rose-200',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  'Not Enrolled': 'bg-slate-100 text-slate-600 border-slate-200',
  'Not Booked': 'bg-slate-100 text-slate-600 border-slate-200',
  skipped: 'bg-slate-100 text-slate-600 border-slate-200',
};

export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => {
  const label = status || 'Unknown';
  const style = STATUS_STYLES[label] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${style}`}
    >
      {label}
    </span>
  );
};
