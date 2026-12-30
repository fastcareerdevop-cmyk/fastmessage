import React, { createContext, useContext, useEffect, useState } from 'react';
import { authApi, type LoginSession, type LoginStep } from '../services/api';
import type { AdminUser } from '../types/campaign';

interface AuthContextValue {
  user: AdminUser | null;
  token: string | null;
  loading: boolean;
  // Gives the OTP step when the server asks for a code, or null when the login is complete.
  login: (email: string, password: string) => Promise<LoginStep | null>;
  verifyLogin: (step: string, otp: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AdminUser | null>(() => {
    const saved = localStorage.getItem('fastmessage_user');
    if (!saved) return null;
    try {
      return JSON.parse(saved);
    } catch {
      return null;
    }
  });
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem('fastmessage_token')
  );
  const [loading, setLoading] = useState<boolean>(Boolean(token));

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    authApi
      .me()
      .then((freshUser) => {
        setUser(freshUser);
        localStorage.setItem('fastmessage_user', JSON.stringify(freshUser));
      })
      .catch(() => {
        localStorage.removeItem('fastmessage_token');
        localStorage.removeItem('fastmessage_user');
        setToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  const start = (res: LoginSession) => {
    localStorage.setItem('fastmessage_token', res.token);
    localStorage.setItem('fastmessage_user', JSON.stringify(res.user));
    setToken(res.token);
    setUser(res.user);
  };
  const login = async (email: string, password: string) => {
    const res = await authApi.login(email, password);
    if (res.otpRequired) return res;
    start(res);
    return null;
  };
  const verifyLogin = async (step: string, otp: string) => start(await authApi.verifyLogin(step, otp));

  const logout = () => {
    localStorage.removeItem('fastmessage_token');
    localStorage.removeItem('fastmessage_user');
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, verifyLogin, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
