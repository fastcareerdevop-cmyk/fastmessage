import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Filter,
  RotateCcw,
  Download,
  CheckSquare,
  Square,
  ArrowUpDown,
  Pencil,
  Trash2,
  Users,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';
import {
  AudienceFilterCriteria,
  AudienceRecord,
  AudienceSourceKey,
  DEFAULT_FILTER_CRITERIA,
  FilterMetadata,
} from '../types/campaign';
import { EditPersonModal } from './EditPersonModal';
import { Pager } from './Pager';
import { StatusBadge } from './StatusBadge';
import { TableFilters } from './TableFilters';

// The lists on the Audience Management page.
const SOURCES: Array<{ key: AudienceSourceKey; label: string }> = [
  { key: 'order_list', label: 'Order List' },
  { key: 'ca_data', label: 'CA Data' },
  { key: 'download_data', label: 'Download Data' },
  { key: 'excel_upload', label: 'Upload Excel' },
];
// The people of every file uploaded in Create Campaign, not of one campaign.
const ALL_UPLOADS = 'all-uploads';

export interface AudienceSelectionState {
  selectionMode: 'all_filtered' | 'manual';
  selectedContactKeys: string[];
  excludedContactKeys: string[];
}

interface AudienceFilterPanelProps {
  criteria: AudienceFilterCriteria;
  onCriteriaChange: (next: AudienceFilterCriteria) => void;
  selection: AudienceSelectionState;
  onSelectionChange: (next: AudienceSelectionState) => void;
  showAudienceSources?: boolean;
  onTotalChange?: (total: number) => void;
  showWhatsAppConsent?: boolean;
  allowPreferenceToggle?: boolean;
  allowDelete?: boolean;
  onContinue?: () => void;
  // With this, the filters are the columns of the chosen tables and nobody is listed until they are applied.
  tableFilters?: { applied: boolean; setApplied: (applied: boolean) => void };
}

export const AudienceFilterPanel: React.FC<AudienceFilterPanelProps> = ({
  criteria,
  onCriteriaChange,
  selection,
  onSelectionChange,
  showAudienceSources = true,
  onTotalChange,
  showWhatsAppConsent = false,
  allowPreferenceToggle = false,
  allowDelete = false,
  onContinue,
  tableFilters,
}) => {
  const waiting = !!tableFilters && !tableFilters.applied;
  const [draft, setDraft] = useState<AudienceFilterCriteria>(criteria);
  const [meta, setMeta] = useState<FilterMetadata | null>(null);
  const [items, setItems] = useState<AudienceRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [cityDropdownOpen, setCityDropdownOpen] = useState(false);

  useEffect(() => {
    setDraft(criteria);
  }, [criteria]);

  useEffect(() => {
    campaignApi
      .getAudienceMeta()
      .then(setMeta)
      .catch(() => {});
  }, []);

  // Only the newest answer is shown, even when an older one comes back later.
  const requestNo = useRef(0);
  const fetchAudience = async (activeCriteria: AudienceFilterCriteria) => {
    const no = ++requestNo.current;
    setLoading(true);
    try {
      const res = await campaignApi.filterAudience(activeCriteria);
      if (no !== requestNo.current) return;
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      onTotalChange?.(res.total);
    } catch (err: any) {
      if (no === requestNo.current) toast.error(err?.response?.data?.message || 'Failed to fetch filtered audience');
    } finally {
      if (no === requestNo.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (waiting) {
      requestNo.current++; // an answer still on its way is for the old filters
      setItems([]);
      setTotal(0);
      setTotalPages(0);
      setLoading(false);
      onTotalChange?.(0);
    } else fetchAudience(criteria);
  }, [criteria, waiting]);

  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(typing.current), []);
  const applyNow = (next: AudienceFilterCriteria) => {
    clearTimeout(typing.current);
    setDraft(next);
    onCriteriaChange({ ...next, page: 1 });
  };
  // Text boxes search shortly after the typing stops.
  const applySoon = (next: AudienceFilterCriteria) => {
    clearTimeout(typing.current);
    setDraft(next);
    typing.current = setTimeout(() => onCriteriaChange({ ...next, page: 1 }), 500);
  };

  const handleApplyFilters = (e?: React.FormEvent) => {
    e?.preventDefault();
    applyNow(draft);
  };

  // What is being filtered right now, for the message when nobody matches.
  const activeFilters = [
    criteria.course !== 'All Courses' && `Course: ${criteria.course}`,
    criteria.enrollment !== 'All' && `Enrollment: ${criteria.enrollment}`,
    criteria.orderDate !== 'All Dates' && `Order Date: ${criteria.orderDate === 'Custom Date Range'
      ? [criteria.startDate, criteria.endDate].filter(Boolean).map((d) => d.split('-').reverse().join('/')).join(' to ') || 'no dates chosen' : criteria.orderDate}`,
    criteria.lectureBooking !== 'All' && `Lecture: ${criteria.lectureBooking}`,
    criteria.studentName.trim() && `Name: ${criteria.studentName.trim()}`,
    criteria.mobile.trim() && `Mobile: ${criteria.mobile.trim()}`,
    (criteria.cities.length > 0 || criteria.city.trim()) && `City: ${[...criteria.cities, criteria.city.trim()].filter(Boolean).join(', ')}`,
    criteria.attempt !== 'All Attempts' && `Attempt: ${criteria.attempt}`,
    criteria.search.trim() && `Search: ${criteria.search.trim()}`,
  ].filter(Boolean) as string[];

  const handleClearFilters = () => {
    clearTimeout(typing.current);
    const reset: AudienceFilterCriteria = {
      ...DEFAULT_FILTER_CRITERIA,
      audienceSources: criteria.audienceSources,
      excelUploadId: criteria.excelUploadId,
    };
    setDraft(reset);
    onCriteriaChange(reset);
    onSelectionChange({
      selectionMode: 'manual',
      selectedContactKeys: [],
      excludedContactKeys: [],
    });
  };

  // One list at a time. The filters start fresh, so a filter for one list never hides another.
  const chooseSource = (key: AudienceSourceKey) => {
    applyNow({
      ...DEFAULT_FILTER_CRITERIA,
      limit: criteria.limit,
      audienceSources: [key],
      ...(key === 'excel_upload' ? { excelUploadId: ALL_UPLOADS } : {}),
    });
    // People ticked in another list are not part of this one.
    onSelectionChange({ selectionMode: 'manual', selectedContactKeys: [], excludedContactKeys: [] });
  };

  const toggleCitySelection = (cityName: string) => {
    const exists = draft.cities.includes(cityName);
    const nextCities = exists
      ? draft.cities.filter((c) => c !== cityName)
      : [...draft.cities, cityName];
    applyNow({ ...draft, cities: nextCities });
  };

  const isRowSelected = (contactKey: string) => {
    if (selection.selectionMode === 'all_filtered') {
      return !selection.excludedContactKeys.includes(contactKey);
    }
    return selection.selectedContactKeys.includes(contactKey);
  };

  const toggleRow = (contactKey: string) => {
    if (selection.selectionMode === 'all_filtered') {
      const excluded = selection.excludedContactKeys.includes(contactKey)
        ? selection.excludedContactKeys.filter((k) => k !== contactKey)
        : [...selection.excludedContactKeys, contactKey];
      onSelectionChange({ ...selection, excludedContactKeys: excluded });
    } else {
      const selected = selection.selectedContactKeys.includes(contactKey)
        ? selection.selectedContactKeys.filter((k) => k !== contactKey)
        : [...selection.selectedContactKeys, contactKey];
      onSelectionChange({ ...selection, selectedContactKeys: selected });
    }
  };

  const handleSelectAllFiltered = () => {
    onSelectionChange({
      selectionMode: 'all_filtered',
      selectedContactKeys: [],
      excludedContactKeys: [],
    });
    toast.success(`Selected all ${total} matching students across all pages`);
  };

  const handleDeselectAll = () => {
    onSelectionChange({
      selectionMode: 'manual',
      selectedContactKeys: [],
      excludedContactKeys: [],
    });
  };

  const totalSelectedCount =
    selection.selectionMode === 'all_filtered'
      ? Math.max(0, total - selection.excludedContactKeys.length)
      : selection.selectedContactKeys.length;

  const handleSort = (column: string) => {
    const nextOrder =
      criteria.sortBy === column && criteria.sortOrder === 'asc' ? 'desc' : 'asc';
    applyNow({ ...draft, sortBy: column, sortOrder: nextOrder as 'asc' | 'desc' });
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const blob = await campaignApi.exportAudienceExcel({
        filterCriteria: criteria,
        selectionMode: totalSelectedCount > 0 ? selection.selectionMode : 'all_filtered',
        selectedContactKeys: selection.selectedContactKeys,
        excludedContactKeys: selection.excludedContactKeys,
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `filtered-audience-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
      toast.success('Audience exported to Excel');
    } catch {
      toast.error('Failed to export Excel');
    } finally {
      setExporting(false);
    }
  };

  const [savingConsent, setSavingConsent] = useState(false);
  const handleRecordConsent = async () => {
    if (!window.confirm(`Have all ${totalSelectedCount} selected people agreed to get WhatsApp messages from you? Confirm only if they have. This saves their consent and does not send anything.`)) return;
    setSavingConsent(true);
    try {
      const r = await campaignApi.recordConsent({
        filterCriteria: criteria,
        selectionMode: selection.selectionMode,
        selectedContactKeys: selection.selectedContactKeys,
        excludedContactKeys: selection.excludedContactKeys,
      });
      const left = [r.optedOut && `${r.optedOut} opted out`, r.invalidMobile && `${r.invalidMobile} without a valid mobile`].filter(Boolean);
      toast.success(`Consent saved for ${r.recorded} people${left.length ? `. Left out: ${left.join(', ')}` : ''}`);
      fetchAudience(criteria);
    } catch {
      toast.error('Could not save consent. Try again.');
    } finally {
      setSavingConsent(false);
    }
  };

  const [editing, setEditing] = useState<AudienceRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  // One person from the row button, or everyone selected.
  const handleDelete = async (row?: AudienceRecord) => {
    const count = row ? 1 : totalSelectedCount;
    const lists = criteria.audienceSources.map((k) => meta?.audienceSources.find((s) => s.key === k)?.label || k).join(', ');
    const text = `Delete ${row ? `${row.studentName} (${row.mobile || row.email || 'no contact'})` : `${count} selected people`} from ${lists}?\n\n` +
      'All their rows in these lists are deleted. This cannot be undone. The Message Report stays.';
    if (count > 10 ? window.prompt(text + '\n\nType DELETE to confirm.')?.trim().toUpperCase() !== 'DELETE' : !window.confirm(text)) return;
    setDeleting(true);
    try {
      const r = await campaignApi.deleteAudience({
        expected: count,
        filterCriteria: criteria,
        selectionMode: row ? 'manual' : selection.selectionMode,
        selectedContactKeys: row ? [row.contactKey] : selection.selectedContactKeys,
        excludedContactKeys: row ? [] : selection.excludedContactKeys,
      });
      toast.success(`${r.deleted} ${r.deleted === 1 ? 'person' : 'people'} deleted`);
      onSelectionChange(row
        ? { ...selection, selectedContactKeys: selection.selectedContactKeys.filter((k) => k !== row.contactKey) }
        : { selectionMode: 'manual', selectedContactKeys: [], excludedContactKeys: [] });
      campaignApi.getAudienceMeta().then(setMeta).catch(() => {});
      const last = Math.max(1, Math.ceil((total - r.deleted) / criteria.limit));
      if (criteria.page > last) onCriteriaChange({ ...criteria, page: last });
      else fetchAudience(criteria);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not delete. Try again.');
      fetchAudience(criteria);
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleOptOut = async (
    record: AudienceRecord,
    channel: 'whatsapp' | 'email'
  ) => {
    try {
      const optIn = record.whatsappOptOut || !record.whatsappConsent;
      if (channel === 'whatsapp' && optIn &&
          !window.confirm(`Has ${record.studentName} (${record.mobile}) explicitly agreed to receive WhatsApp messages? Confirm only with their permission. This saves consent without sending a message.`)) return;
      await campaignApi.updatePreference({
        contactKey: record.contactKey,
        studentId: record.studentId,
        ...(channel === 'whatsapp'
          ? {
              whatsappOptOut: !optIn,
              whatsappConsent: optIn,
            }
          : {
              emailOptOut: !record.emailOptOut,
              emailConsent: record.emailOptOut,
            }),
      });
      toast.success('Preference updated');
      fetchAudience(criteria);
    } catch {
      toast.error('Failed to update preference');
    }
  };

  const courseOptions = meta?.courses?.length
    ? ['All Courses', ...meta.courses]
    : ['All Courses', 'CA Foundation', 'CA Inter', 'CA Final', 'CMA', 'CS'];

  const mobileWarning =
    draft.mobile.trim().length > 0 && !/^[0-9+\-\s()]{3,15}$/.test(draft.mobile.trim());

  const actions = (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleSelectAllFiltered}
          disabled={total === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 disabled:opacity-50"
        >
          <CheckSquare size={14} /> Select All ({total})
        </button>
        <button
          type="button"
          onClick={handleDeselectAll}
          disabled={totalSelectedCount === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 rounded-lg border border-slate-300 disabled:opacity-50"
        >
          <Square size={14} /> Deselect All
        </button>
        <button
          type="button"
          onClick={handleExportExcel}
          disabled={exporting || total === 0}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200 disabled:opacity-50"
        >
          <Download size={14} /> {exporting ? 'Exporting...' : 'Export to Excel'}
        </button>
        {onContinue && (
          <button
            type="button"
            onClick={onContinue}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm"
          >
            Continue →
          </button>
        )}
      </div>
  );

  return (
    <div className="space-y-5">
      {/* Audience Sources */}
      {showAudienceSources && meta?.audienceSources && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Audience Sources</h3>
              <p className="text-xs text-slate-500">
                Click a list to see its people. Duplicate contacts are merged automatically.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {SOURCES.map((src) => {
              const active = draft.audienceSources.includes(src.key);
              return (
                <button
                  key={src.key}
                  type="button"
                  onClick={() => chooseSource(src.key)}
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg border text-left transition-all ${
                    active
                      ? 'bg-indigo-50 border-indigo-500 text-indigo-800 shadow-sm'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="text-xs font-semibold truncate pr-2">{src.label}</span>
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {meta.audienceSources.find((s) => s.key === src.key)?.count ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tableFilters ? (
        <TableFilters sources={criteria.audienceSources} uploadId={criteria.excelUploadId} applied={criteria.tableFilters ?? null}
          onChange={() => tableFilters.setApplied(false)}
          onApply={(chosen) => { onCriteriaChange({ ...criteria, tableFilters: chosen, page: 1 }); tableFilters.setApplied(true); }}
          onClear={() => {
            onCriteriaChange({ ...criteria, tableFilters: {}, page: 1 });
            tableFilters.setApplied(false);
            onSelectionChange({ selectionMode: 'all_filtered', selectedContactKeys: [], excludedContactKeys: [] });
          }}>
          <div className="flex justify-end pt-3 border-t border-slate-100">{actions}</div>
        </TableFilters>
      ) : (
      <form
        onSubmit={handleApplyFilters}
        className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Filter size={18} className="text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">Advanced Audience Filters</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <RotateCcw size={14} /> Clear All Filters
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm"
            >
              <Filter size={14} /> Apply Filters
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Filter 1: Course */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">1. Course</label>
            <select
              value={draft.course}
              onChange={(e) => applyNow({ ...draft, course: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {courseOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* Filter 2: Enrollment Status */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              2. Enrollment Status
            </label>
            <select
              value={draft.enrollment}
              onChange={(e) => applyNow({ ...draft, enrollment: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="All">All</option>
              <option value="Enrolled">Enrolled</option>
              <option value="Not Enrolled">Not Enrolled</option>
              <option value="Pending">Pending</option>
            </select>
          </div>

          {/* Filter 3: Order Date */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              3. Order Date
            </label>
            <select
              value={draft.orderDate}
              onChange={(e) => applyNow({ ...draft, orderDate: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="All Dates">All Dates</option>
              <option value="Today">Today</option>
              <option value="Last 7 Days">Last 7 Days</option>
              <option value="Last 30 Days">Last 30 Days</option>
              <option value="Last 3 Months">Last 3 Months</option>
              <option value="Custom Date Range">Custom Date Range</option>
            </select>
          </div>

          {/* Filter 4: Lecture Booking */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              4. Lecture Booking
            </label>
            <select
              value={draft.lectureBooking}
              onChange={(e) => applyNow({ ...draft, lectureBooking: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="All">All</option>
              <option value="Booked">Booked</option>
              <option value="Not Booked">Not Booked</option>
            </select>
          </div>

          {/* Filter 5: Student Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              5. Student Name
            </label>
            <input
              type="text"
              value={draft.studentName}
              onChange={(e) => applySoon({ ...draft, studentName: e.target.value })}
              placeholder="e.g., Rahul"
              name="audience-filter-5"
              autoComplete="off"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          {/* Filter 6: Mobile Number */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              6. Mobile Number
            </label>
            <input
              type="text"
              value={draft.mobile}
              onChange={(e) => applySoon({ ...draft, mobile: e.target.value })}
              placeholder="Complete or partial mobile"
              name="audience-filter-6"
              autoComplete="off"
              className={`w-full rounded-lg border px-3 py-2 text-sm ${
                mobileWarning ? 'border-rose-400' : 'border-slate-300'
              }`}
            />
            {mobileWarning && (
              <p className="text-[11px] text-rose-600 mt-0.5">Enter digits only for mobile search</p>
            )}
          </div>

          {/* Filter 7: City (Search + Multi-Select) */}
          <div className="relative">
            <label className="block text-xs font-semibold text-slate-700 mb-1">7. City</label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={draft.city}
                onChange={(e) => applySoon({ ...draft, city: e.target.value })}
                placeholder="Type a city"
                list="audience-cities"
                name="audience-filter-7"
                autoComplete="off"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <datalist id="audience-cities">{meta?.cities.map((c) => <option key={c} value={c} />)}</datalist>
              {meta?.cities && meta.cities.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCityDropdownOpen((v) => !v)}
                  className="px-2.5 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 shrink-0"
                  title="Select multiple cities"
                >
                  {draft.cities.length > 0 ? `${draft.cities.length} selected` : 'List'}
                </button>
              )}
            </div>
            {cityDropdownOpen && meta?.cities && (
              <div className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg p-2 max-h-48 overflow-y-auto">
                {meta.cities.map((c) => (
                  <label
                    key={c}
                    className="flex items-center gap-2 px-2 py-1 text-xs hover:bg-slate-50 rounded cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={draft.cities.includes(c)}
                      onChange={() => toggleCitySelection(c)}
                    />
                    <span>{c}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Filter 8: Attempt */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">8. Attempt</label>
            <select
              value={draft.attempt}
              disabled={meta?.hasAttempts === false && draft.attempt === 'All Attempts'}
              onChange={(e) => applyNow({ ...draft, attempt: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="All Attempts">All Attempts</option>
              <option value="1st Attempt">1st Attempt</option>
              <option value="2nd Attempt">2nd Attempt</option>
              <option value="3rd Attempt">3rd Attempt</option>
              <option value="4th Attempt">4th Attempt</option>
              <option value="Multiple Attempts">Multiple Attempts</option>
            </select>
            {meta?.hasAttempts === false && <p className="text-[11px] text-slate-500 mt-0.5">Your data has no attempt column</p>}
          </div>
        </div>

        {/* Custom Date Range */}
        {draft.orderDate === 'Custom Date Range' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={draft.startDate}
                onChange={(e) => applyNow({ ...draft, startDate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                value={draft.endDate}
                onChange={(e) => applyNow({ ...draft, endDate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        )}

        {/* Quick Search & Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={draft.search}
              onChange={(e) => applySoon({ ...draft, search: e.target.value })}
              placeholder="Quick search by name, mobile, email, city..."
              name="audience-filter-search"
              autoComplete="off"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300"
            />
          </div>

          {actions}
        </div>
      </form>
      )}

      {/* Dynamic Counts Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Users size={18} className="text-indigo-600" />
            <span className="text-xs font-medium text-slate-600">Total Matching Filtered</span>
          </div>
          <span className="text-lg font-bold text-slate-900">{total}</span>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 size={18} className="text-emerald-600" />
            <span className="text-xs font-medium text-slate-600">Total Selected Recipients</span>
          </div>
          <span className="text-lg font-bold text-emerald-700">{totalSelectedCount}</span>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-600">Currently Displayed (Page)</span>
          <span className="text-lg font-bold text-slate-700">{items.length}</span>
        </div>
      </div>

      {showWhatsAppConsent && totalSelectedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-sm text-amber-900">
            WhatsApp messages go only to people whose consent is saved. If everyone you selected has agreed, save it for all of them here.
          </p>
          <button
            type="button"
            onClick={handleRecordConsent}
            disabled={savingConsent}
            className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60"
          >
            {savingConsent ? 'Saving...' : `Record consent for ${totalSelectedCount} selected`}
          </button>
        </div>
      )}

      {editing && (
        <EditPersonModal key={editing.contactKey} person={editing} audienceSources={criteria.audienceSources} courses={meta?.courses || []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            // A new mobile or email gives the person a new key, so the old one must not stay selected.
            onSelectionChange({ ...selection, selectedContactKeys: selection.selectedContactKeys.filter((k) => k !== editing.contactKey) });
            setEditing(null);
            fetchAudience(criteria);
          }} />
      )}

      {/* Audience Result Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {allowDelete && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200">
            <p className="text-sm text-slate-600">
              {totalSelectedCount ? <><b className="text-slate-900">{totalSelectedCount}</b> selected</> : 'Tick the people you want to delete together.'}
            </p>
            <button type="button" onClick={() => handleDelete()} disabled={deleting || !totalSelectedCount}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-40">
              <Trash2 size={16} /> {deleting ? 'Deleting...' : `Delete selected (${totalSelectedCount})`}
            </button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-3 w-10">
                  <input
                    type="checkbox"
                    checked={
                      items.length > 0 && items.every((item) => isRowSelected(item.contactKey))
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        const pageKeys = items.map((i) => i.contactKey);
                        if (selection.selectionMode === 'all_filtered') {
                          onSelectionChange({
                            ...selection,
                            excludedContactKeys: selection.excludedContactKeys.filter(
                              (k) => !pageKeys.includes(k)
                            ),
                          });
                        } else {
                          const merged = Array.from(
                            new Set([...selection.selectedContactKeys, ...pageKeys])
                          );
                          onSelectionChange({ ...selection, selectedContactKeys: merged });
                        }
                      } else {
                        const pageKeys = items.map((i) => i.contactKey);
                        if (selection.selectionMode === 'all_filtered') {
                          const mergedExcl = Array.from(
                            new Set([...selection.excludedContactKeys, ...pageKeys])
                          );
                          onSelectionChange({ ...selection, excludedContactKeys: mergedExcl });
                        } else {
                          onSelectionChange({
                            ...selection,
                            selectedContactKeys: selection.selectedContactKeys.filter(
                              (k) => !pageKeys.includes(k)
                            ),
                          });
                        }
                      }
                    }}
                  />
                </th>
                {[
                  { key: 'studentName', label: 'Student Name' },
                  { key: 'mobile', label: 'Mobile' },
                  { key: 'email', label: 'Email' },
                  { key: 'course', label: 'Course' },
                  { key: 'enrollmentStatus', label: 'Enrollment' },
                  { key: 'orderDate', label: 'Order Date' },
                  { key: 'lectureBooking', label: 'Lecture Booking' },
                  { key: 'city', label: 'City' },
                  // The imported tables have no attempt column.
                  ...(tableFilters ? [] : [{ key: 'attempt', label: 'Attempt' }]),
                ].map((col) => (
                  <th
                    key={col.key}
                    onClick={() => handleSort(col.key)}
                    className="py-3 px-3 cursor-pointer hover:bg-slate-100 select-none whitespace-nowrap"
                  >
                    <div className="inline-flex items-center gap-1">
                      <span>{col.label}</span>
                      <ArrowUpDown size={12} className="text-slate-400" />
                    </div>
                  </th>
                ))}
                {tableFilters && <th className="py-3 px-3 whitespace-nowrap">Do not send</th>}
                {allowPreferenceToggle && <th className="py-3 px-3 whitespace-nowrap">Consent</th>}
                {allowDelete && <th className="py-3 px-3 whitespace-nowrap sticky right-0 bg-slate-50 border-l border-slate-200">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={10 + (allowPreferenceToggle ? 1 : 0) + (allowDelete ? 1 : 0)} className="py-12 text-center text-slate-500">
                    Loading filtered audience...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={10 + (allowPreferenceToggle ? 1 : 0) + (allowDelete ? 1 : 0)} className="py-12 text-center">
                    <div className="flex flex-col items-center gap-2 text-slate-500">
                      <AlertCircle size={28} className="text-slate-300" />
                      <p className="font-medium text-slate-700">{waiting ? 'Set your filters and press Apply Filters' : 'No matching students found'}</p>
                      {tableFilters ? (
                        <p className="text-xs">{waiting ? 'The list appears here after that.' : 'No row matches all the filters. Remove or change one and apply again.'}</p>
                      ) : activeFilters.length ? (
                        <>
                          <p className="text-sm">Nobody in this list matches {activeFilters.join(' + ')}</p>
                          {(criteria.city.trim() || criteria.cities.length > 0) && !!meta?.cities.length && (
                            <p className="text-xs max-w-xl">Cities in your data: {meta.cities.slice(0, 15).join(', ')}{meta.cities.length > 15 ? ` and ${meta.cities.length - 15} more` : ''}</p>
                          )}
                          <button type="button" onClick={handleClearFilters} className="text-sm font-semibold text-indigo-700 underline">Clear filters</button>
                        </>
                      ) : <p className="text-xs">{criteria.audienceSources.includes('excel_upload') ? 'No file uploaded yet. Files you upload in Create Campaign show here.' : 'This list is empty. Add people on the Import Excel page.'}</p>}
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.contactKey} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-3">
                      <input
                        type="checkbox"
                        checked={isRowSelected(row.contactKey)}
                        onChange={() => toggleRow(row.contactKey)}
                      />
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-900">{row.studentName}</div>
                      {!!row.otherNames?.length && <div className="text-[11px] text-slate-600">Also: {row.otherNames.join(', ')}</div>}
                      <div className="text-[11px] text-slate-400">
                        {row.registrationId || row.sources.join(', ')}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {row.mobile ? (
                        <span
                          className={
                            row.hasValidMobile ? 'text-slate-700' : 'text-rose-600 font-medium'
                          }
                        >
                          {row.mobile}
                        </span>
                      ) : (
                        <span className="text-xs text-rose-500 italic">Missing</span>
                      )}
                      {showWhatsAppConsent && row.hasValidMobile && (
                        <div className="mt-1 text-xs">
                          {row.doNotSend ? (
                            <span className="font-semibold text-rose-700">Do not send</span>
                          ) : row.whatsappOptOut ? (
                            <span className="text-rose-700">WA opted out · review in Audience Management</span>
                          ) : row.whatsappConsent ? (
                            <span className="text-emerald-700">WA: OK</span>
                          ) : (
                            <button type="button" className="text-amber-800 underline"
                              onClick={() => handleToggleOptOut(row, 'whatsapp')}>
                              WA: No consent · Record consent
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      {row.email ? (
                        <span
                          className={
                            row.hasValidEmail ? 'text-slate-700' : 'text-rose-600 font-medium'
                          }
                        >
                          {row.email}
                        </span>
                      ) : (
                        <span className="text-xs text-rose-500 italic">Missing</span>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-700">
                      {row.course || '-'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <StatusBadge status={row.enrollmentStatus} />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-600 text-xs">
                      {row.orderDate
                        ? new Date(row.orderDate).toLocaleDateString('en-IN')
                        : '-'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <StatusBadge status={row.lectureBooking} />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-700">
                      {row.city || '-'}
                      {!!row.otherCities?.length && <div className="text-[11px] text-slate-600">Also: {row.otherCities.join(', ')}</div>}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-700 text-xs">
                      {!tableFilters ? row.attempt || '-' : row.doNotSend
                        ? <span className="px-2 py-0.5 rounded text-[11px] font-semibold border bg-rose-50 text-rose-700 border-rose-200">Yes</span>
                        : 'No'}
                    </td>
                    {allowPreferenceToggle && (
                      <td className="py-3 px-3 whitespace-nowrap">
                        {row.doNotSend ? (
                          <span title="Marked on the Import Excel page. Upload the same row with No to allow messages again."
                            className="px-2 py-0.5 rounded text-[11px] font-semibold border bg-rose-50 text-rose-700 border-rose-200">Do not send</span>
                        ) : (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleOptOut(row, 'whatsapp')}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                              row.whatsappOptOut
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            WA: {row.whatsappOptOut ? 'Opted Out' : row.whatsappConsent ? 'OK' : 'No consent'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleOptOut(row, 'email')}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                              row.emailOptOut
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            Email: {row.emailOptOut ? 'Opted Out' : 'OK'}
                          </button>
                        </div>
                        )}
                      </td>
                    )}
                    {allowDelete && (
                      <td className="py-3 px-3 whitespace-nowrap sticky right-0 bg-white border-l border-slate-200">
                        <div className="flex gap-2">
                          <button type="button" onClick={() => setEditing(row)} disabled={deleting} aria-label={`Edit ${row.studentName}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50 disabled:opacity-40">
                            <Pencil size={14} /> Edit
                          </button>
                          <button type="button" onClick={() => handleDelete(row)} disabled={deleting} aria-label={`Delete ${row.studentName}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-40">
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <Pager page={criteria.page} totalPages={totalPages} total={total} limit={criteria.limit}
          onPage={(page) => onCriteriaChange({ ...criteria, page })}
          onLimit={(limit) => onCriteriaChange({ ...criteria, limit, page: 1 })} />
      </div>
    </div>
  );
};
