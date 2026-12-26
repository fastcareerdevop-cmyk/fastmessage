import React, { useState } from 'react';
import { X } from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi } from '../services/api';
import { AudienceRecord, AudienceSourceKey } from '../types/campaign';

interface EditPersonModalProps {
  person: AudienceRecord;
  audienceSources: AudienceSourceKey[];
  courses: string[];
  onClose: () => void;
  onSaved: () => void;
}

const IMPORTED = ['Order List', 'CA Data', 'Download Data', 'Uploaded Excel'];

export const EditPersonModal: React.FC<EditPersonModalProps> = ({ person, audienceSources, courses, onClose, onSaved }) => {
  const start = {
    name: person.studentName || '', mobile: person.mobile || '', email: person.email || '', course: person.course || '', city: person.city || '',
    doNotSend: !!person.doNotSend,
    whatsappConsent: false,
  };
  const [form, setForm] = useState(start);
  const [saving, setSaving] = useState(false);
  const imported = person.sources.some((s) => IMPORTED.includes(s));

  // Consent belongs to the number, so a new one has none until it is confirmed here.
  const newMobile = form.mobile.trim() !== start.mobile;
  const askConsent = !!form.mobile.trim() && !form.doNotSend && !(person.whatsappOptOut && !person.doNotSend) && (newMobile || !person.whatsappConsent);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    // Only what was changed is sent, so everything else stays as it was imported.
    const changes = Object.fromEntries(Object.entries(form)
      .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])
      .filter(([k, v]) => v !== start[k as keyof typeof start] && (k !== 'whatsappConsent' || askConsent)));
    if (!Object.keys(changes).length) { onClose(); return; }
    setSaving(true);
    try {
      await campaignApi.editPerson({ contactKey: person.contactKey, audienceSources, changes });
      toast.success('Details saved');
      onSaved();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not save. Try again.');
      setSaving(false);
    }
  };

  const field = (key: 'name' | 'mobile' | 'email' | 'course' | 'city', label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input value={form[key]} maxLength={200} onChange={(e) => setForm({ ...form, [key]: e.target.value, ...(key === 'mobile' ? { whatsappConsent: false } : {}) })}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" {...extra} />
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === 'Escape' && !saving) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-label="Edit details" onSubmit={save} className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900">Edit details</h3>
          <button type="button" aria-label="Close" disabled={saving} onClick={onClose} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>
        {field('name', 'Student Name', { required: true, autoFocus: true })}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {field('mobile', 'Mobile', { inputMode: 'tel' })}
          {field('email', 'Email', { type: 'email' })}
          {field('course', 'Course', { list: 'edit-courses' })}
          {field('city', 'City')}
        </div>
        <datalist id="edit-courses">{courses.map((c) => <option key={c} value={c} />)}</datalist>
        {imported && (
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input type="checkbox" checked={form.doNotSend} onChange={(e) => setForm({ ...form, doNotSend: e.target.checked })} />
            Do not send messages to this person
          </label>
        )}
        {askConsent && (
          <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <input type="checkbox" className="mt-1" checked={form.whatsappConsent} onChange={(e) => setForm({ ...form, whatsappConsent: e.target.checked })} />
            <span>
              This person has agreed to get WhatsApp messages on {form.mobile.trim()}
              <span className="block text-xs">Without this, WhatsApp campaigns will skip this number.</span>
            </span>
          </label>
        )}
        <p className="text-xs text-slate-500">
          Saved on all rows of this person in the lists you are viewing.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="px-4 py-2 text-sm font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60">{saving ? 'Saving...' : 'Save'}</button>
        </div>
      </form>
    </div>
  );
};
