import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Send,
  Users,
  MessageCircle,
  Mail,
  CheckCircle2,
  XCircle,
  Clock,
  BarChart3,
  Plus,
  ExternalLink,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';
import type { DashboardStats } from '../types/campaign';
import { StatusBadge } from '../components/StatusBadge';

export const CampaignDashboardPage: React.FC = () => {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    campaignApi
      .getDashboard()
      .then(setStats)
      .catch(() => toast.error('Failed to load dashboard statistics'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="py-16 text-center text-sm text-slate-500">
        Loading Campaign Dashboard...
      </div>
    );
  }

  const kpis = stats?.kpis;
  const cards = [
    {
      label: 'Total Campaigns',
      value: kpis?.totalCampaigns ?? 0,
      icon: BarChart3,
      color: 'bg-indigo-50 text-indigo-600',
    },
    {
      label: 'Total Recipients',
      value: kpis?.totalRecipients ?? 0,
      icon: Users,
      color: 'bg-slate-100 text-slate-700',
    },
    {
      label: 'WhatsApp Sent',
      value: kpis?.whatsappMessagesSent ?? 0,
      icon: MessageCircle,
      color: 'bg-emerald-50 text-emerald-600',
    },
    {
      label: 'Emails Sent',
      value: kpis?.emailsSent ?? 0,
      icon: Mail,
      color: 'bg-blue-50 text-blue-600',
    },
    {
      label: 'Delivered Messages',
      value: kpis?.deliveredMessages ?? 0,
      icon: CheckCircle2,
      color: 'bg-teal-50 text-teal-600',
    },
    {
      label: 'Failed Messages',
      value: kpis?.failedMessages ?? 0,
      icon: XCircle,
      color: 'bg-rose-50 text-rose-600',
    },
    {
      label: 'Pending Messages',
      value: kpis?.pendingMessages ?? 0,
      icon: Clock,
      color: 'bg-amber-50 text-amber-600',
    },
  ];

  const wa = stats?.channelSummary.whatsapp;
  const em = stats?.channelSummary.email;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Campaign Dashboard</h1>
          <p className="text-sm text-slate-500">
            Overview of bulk WhatsApp and Email campaigns, delivery performance, and recent activity.
          </p>
        </div>
        <Link
          to="/admin/campaigns/create"
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-colors"
        >
          <Plus size={16} /> Create Campaign
        </Link>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-7 gap-3">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div
              key={c.label}
              className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between"
            >
              <div className="flex items-center justify-between mb-3">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${c.color}`}>
                  <Icon size={18} />
                </div>
              </div>
              <div>
                <div className="text-2xl font-bold text-slate-900">{c.value}</div>
                <div className="text-xs font-medium text-slate-500 mt-0.5">{c.label}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Channel-wise Reports & Status Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="text-base font-bold text-slate-900">Channel-wise Reports</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-emerald-50/50 border border-emerald-100 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-sm font-bold text-emerald-900">
                  <MessageCircle size={16} /> WhatsApp
                </span>
                <span className="text-xs font-semibold text-emerald-700">
                  {wa?.campaigns ?? 0} campaigns
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 text-center">
                <div className="bg-white rounded-lg p-2 border border-emerald-100">
                  <div className="text-base font-bold text-slate-900">{wa?.sent ?? 0}</div>
                  <div className="text-[11px] text-slate-500">Sent</div>
                </div>
                <div className="bg-white rounded-lg p-2 border border-emerald-100">
                  <div className="text-base font-bold text-emerald-700">{wa?.delivered ?? 0}</div>
                  <div className="text-[11px] text-slate-500">Delivered</div>
                </div>
                <div className="bg-white rounded-lg p-2 border border-emerald-100">
                  <div className="text-base font-bold text-rose-600">{wa?.failed ?? 0}</div>
                  <div className="text-[11px] text-slate-500">Failed</div>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-blue-50/50 border border-blue-100 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-sm font-bold text-blue-900">
                  <Mail size={16} /> Email
                </span>
                <span className="text-xs font-semibold text-blue-700">
                  {em?.campaigns ?? 0} campaigns
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 text-center">
                <div className="bg-white rounded-lg p-2 border border-blue-100">
                  <div className="text-base font-bold text-slate-900">{em?.sent ?? 0}</div>
                  <div className="text-[11px] text-slate-500">Sent</div>
                </div>
                <div className="bg-white rounded-lg p-2 border border-blue-100">
                  <div className="text-base font-bold text-blue-700">{em?.delivered ?? 0}</div>
                  <div className="text-[11px] text-slate-500">Delivered</div>
                </div>
                <div className="bg-white rounded-lg p-2 border border-blue-100">
                  <div className="text-base font-bold text-rose-600">{em?.failed ?? 0}</div>
                  <div className="text-[11px] text-slate-500">Failed</div>
                </div>
              </div>
            </div>
          </div>

          {/* Date-wise Reports */}
          <div className="pt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Date-wise Performance
            </h3>
            {stats?.dateReports && stats.dateReports.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 px-3">WhatsApp Sent</th>
                      <th className="py-2 px-3">Email Sent</th>
                      <th className="py-2 px-3">Delivered</th>
                      <th className="py-2 px-3">Failed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stats.dateReports.map((d) => (
                      <tr key={d.date}>
                        <td className="py-2 pr-3 font-medium text-slate-800">{d.date}</td>
                        <td className="py-2 px-3 text-emerald-700 font-semibold">{d.whatsapp}</td>
                        <td className="py-2 px-3 text-blue-700 font-semibold">{d.email}</td>
                        <td className="py-2 px-3 text-slate-700">{d.delivered}</td>
                        <td className="py-2 px-3 text-rose-600">{d.failed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-400">No date-wise activity yet.</p>
            )}
          </div>
        </div>

        {/* Campaign Status Breakdown */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-base font-bold text-slate-900 mb-4">Campaign Status</h2>
          <div className="space-y-2.5">
            {stats?.statusBreakdown && Object.keys(stats.statusBreakdown).length > 0 ? (
              Object.entries(stats.statusBreakdown).map(([status, count]) => (
                <div
                  key={status}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-100"
                >
                  <StatusBadge status={status} />
                  <span className="text-sm font-bold text-slate-800">{count}</span>
                </div>
              ))
            ) : (
              <p className="text-xs text-slate-400">No campaigns created yet.</p>
            )}
          </div>
        </div>
      </div>

      {/* Recent Campaigns */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Recent Campaigns</h2>
          <Link
            to="/admin/campaigns/history"
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            View All History →
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Campaign Name</th>
                <th className="py-3 px-4">Channel</th>
                <th className="py-3 px-4">Template</th>
                <th className="py-3 px-4">Recipients</th>
                <th className="py-3 px-4">Delivered</th>
                <th className="py-3 px-4">Failed</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats?.recentCampaigns.length ? (
                stats.recentCampaigns.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-semibold text-slate-900">{c.campaignName}</td>
                    <td className="py-3 px-4 capitalize">
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${
                          c.channel === 'whatsapp'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {c.channel === 'whatsapp' ? (
                          <MessageCircle size={12} />
                        ) : (
                          <Mail size={12} />
                        )}
                        {c.channel}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 text-xs">
                      {c.template?.name || '-'}
                    </td>
                    <td className="py-3 px-4 font-medium">{c.totalRecipients}</td>
                    <td className="py-3 px-4 text-emerald-700 font-semibold">
                      {c.deliveredCount}
                    </td>
                    <td className="py-3 px-4 text-rose-600 font-semibold">{c.failedCount}</td>
                    <td className="py-3 px-4">
                      <StatusBadge status={c.campaignStatus} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        to={`/admin/campaigns/${c.id}/report`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                      >
                        Report <ExternalLink size={12} />
                      </Link>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400 text-sm">
                    <Send size={24} className="mx-auto mb-2 text-slate-300" />
                    No campaigns found. Create your first campaign to get started.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
