import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shield, Lock, Mail } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import type { LoginStep } from '../services/api';
import logo from '../assets/fast-logo.webp';

export const LoginPage: React.FC = () => {
  const { login, verifyLogin } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<LoginStep | null>(null);
  const [otp, setOtp] = useState('');
  const [problem, setProblem] = useState('');
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const welcome = () => {
    toast.success('Welcome to FAST Admin Panel');
    navigate('/admin/campaigns/dashboard');
  };
  // Also used for a new OTP: the password is checked again and a new code is emailed.
  const signIn = async () => {
    setLoading(true);
    setProblem('');
    try {
      const next = await login(email, password);
      if (next) { setStep(next); setWait(next.resendIn); setOtp(''); } else welcome();
    } catch (err: any) {
      setProblem(err?.response?.data?.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!step) { await signIn(); return; }
    setLoading(true);
    setProblem('');
    try {
      await verifyLogin(step.step, otp);
      welcome();
    } catch (err: any) {
      setProblem(err?.response?.data?.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-8">
        <div className="mb-6 space-y-4">
          <img src={logo} alt="FAST - first attempt success tutorials" width={222} height={59} />
          <div>
            <h1 className="text-xl font-bold text-slate-900">Admin Panel</h1>
            <p className="text-xs text-slate-500">Bulk WhatsApp & Email Campaign System</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {!step ? <>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Admin Email
            </label>
            <div className="relative">
              <Mail size={16} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
            <div className="relative">
              <Lock size={16} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          </> : <>
          <p role="status" className="text-sm text-slate-600">{step.sent ? `OTP sent to ${step.email}` : `Use the OTP already sent to ${step.email}`}</p>
          <label className="block text-xs font-semibold text-slate-700">
            6-digit OTP
            <input value={otp} autoFocus required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" title="6 digits"
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="mt-1 w-full px-3 py-2 text-lg font-normal tracking-widest rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </label>
          <div className="flex items-center justify-between text-sm font-semibold">
            <button type="button" disabled={loading} onClick={() => { setStep(null); setProblem(''); setPassword(''); }} className="text-slate-600">Back</button>
            <button type="button" disabled={loading || wait > 0} onClick={() => void signIn()} className="text-indigo-600 disabled:text-slate-500">
              {wait > 0 ? `New OTP in ${wait}s` : 'Send new OTP'}
            </button>
          </div>
          </>}
          {problem && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{problem}</p>}

          <button
            type="submit"
            disabled={loading || (!!step && otp.length !== 6)}
            className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm rounded-lg transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
          >
            <Shield size={16} />
            {loading ? 'Please wait...' : step ? 'Verify and Sign In' : 'Sign In to Admin Panel'}
          </button>
        </form>
      </div>
    </div>
  );
};
