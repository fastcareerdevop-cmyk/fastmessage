import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { authApi } from '../services/api';

interface Props {
  // Downloads the file with this code. When it throws, the dialog stays open and shows the reason.
  onDownload: (otp: string) => Promise<void>;
  onClose: () => void;
}

// Asks for the code emailed to the signed-in admin before an Excel file is downloaded.
export const ExportOtpDialog: React.FC<Props> = ({ onDownload, onClose }) => {
  const [otp, setOtp] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const asked = useRef(false);

  const send = async () => {
    setSending(true);
    setProblem('');
    try {
      const r = await authApi.sendExportOtp();
      setNote(r.sent ? `OTP sent to ${r.email}` : `Use the OTP already sent to ${r.email}`);
      setWait(r.resendIn);
      if (r.sent) setOtp('');
    } catch (err: any) {
      setProblem(err?.response?.data?.message || 'Could not send the OTP. Try again.');
    }
    setSending(false);
  };
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void send();
  }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    setProblem('');
    try {
      await onDownload(otp);
      onClose();
    } catch (err: any) {
      setProblem(err?.response?.data?.message || 'Could not download the Excel file. Ask for a new OTP and try again.');
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-label="Verify Excel download" onSubmit={submit} className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900">Verify Excel download</h3>
          <button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <p role="status" className="text-sm text-slate-600">{sending ? 'Sending the OTP to your login email...' : note}</p>
        <label className="block text-sm font-medium text-slate-700">
          6-digit OTP
          <input value={otp} autoFocus required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" title="6 digits"
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-lg tracking-widest font-normal" />
        </label>
        {problem && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{problem}</p>}
        <div className="flex items-center justify-between gap-2">
          <button type="button" disabled={sending || busy || wait > 0} onClick={() => void send()} className="text-sm font-semibold text-indigo-600 disabled:text-slate-500">
            {wait > 0 ? `New OTP in ${wait}s` : 'Send new OTP'}
          </button>
          <button type="submit" disabled={busy || otp.length !== 6} className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60">{busy ? 'Downloading...' : 'Download'}</button>
        </div>
      </form>
    </div>,
    document.body
  );
};
