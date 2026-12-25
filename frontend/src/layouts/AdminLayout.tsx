import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Send,
  FileText,
  Users,
  History,
  Settings,
  Shield,
  LogOut,
  Menu,
  X,
  MousePointerClick,
  FileSpreadsheet,
  BarChart3,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import logo from '../assets/fast-logo.webp';

interface AdminLayoutProps {
  children: React.ReactNode;
}

const NAV_ITEMS = [
  {
    to: '/admin/campaigns/dashboard',
    label: 'Campaign Dashboard',
    icon: LayoutDashboard,
  },
  {
    to: '/admin/campaigns/create',
    label: 'Create Campaign',
    icon: Send,
  },
  {
    to: '/admin/campaigns/templates',
    label: 'Message Templates',
    icon: FileText,
  },
  {
    to: '/admin/campaigns/button-replies',
    label: 'Button Replies & Flows',
    icon: MousePointerClick,
  },
  {
    to: '/admin/campaigns/audience',
    label: 'Audience Management',
    icon: Users,
  },
  {
    to: '/admin/import',
    label: 'Import Excel',
    icon: FileSpreadsheet,
  },
  {
    to: '/admin/campaigns/history',
    label: 'Campaign History',
    icon: History,
  },
  {
    to: '/admin/message-report',
    label: 'Message Report',
    icon: BarChart3,
  },
  {
    to: '/admin/campaigns/settings',
    label: 'Communication Settings',
    icon: Settings,
  },
];

export const AdminLayout: React.FC<AdminLayoutProps> = ({ children }) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isActive = (path: string) =>
    location.pathname === path || location.pathname.startsWith(`${path}/`);

  const getLinkClass = (path: string) =>
    `flex items-center gap-3 px-4 py-3 text-sm font-medium rounded-lg transition-colors ${
      isActive(path)
        ? 'bg-indigo-50 text-indigo-700'
        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
    }`;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar */}
      <header className="h-16 bg-white border-b border-slate-200 px-4 md:px-6 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <img src={logo} alt="FAST - first attempt success tutorials" width={158} height={42} className="h-9 sm:h-[42px] w-auto shrink-0" />
          <div>
            <span className="hidden sm:inline font-bold text-slate-900 tracking-tight text-base">
              Admin Panel
            </span>
            <span className="hidden sm:inline-block ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
              Bulk WhatsApp & Email
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:flex flex-col text-right">
            <span className="text-sm font-semibold text-slate-800">
              {user ? `${user.firstName} ${user.lastName}` : 'FAST Admin'}
            </span>
            <span className="text-xs text-slate-500">{user?.email}</span>
          </div>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 rounded-lg border border-slate-200 transition-colors"
          >
            <LogOut size={15} />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col md:flex-row">
        {/* Sidebar: stays in place while the page scrolls. On a short screen the menu scrolls by itself. */}
        <aside
          className={`${
            mobileMenuOpen ? 'block' : 'hidden'
          } md:block w-full md:w-64 bg-white border-r border-slate-200 shrink-0 shadow-sm z-20 md:sticky md:top-16 md:self-start md:h-[calc(100vh-4rem)] md:overflow-y-auto md:overscroll-contain`}
        >
          <div className="p-5">
            <div className="flex items-center gap-3 mb-6 bg-slate-50 p-3 rounded-xl border border-slate-100">
              <div className="w-10 h-10 bg-indigo-100 text-indigo-600 rounded-lg flex items-center justify-center shrink-0">
                <Shield size={20} />
              </div>
              <div className="overflow-hidden">
                <h3 className="font-bold text-slate-900 text-sm truncate">
                  {user?.firstName ? `${user.firstName} (Admin)` : 'FAST Admin'}
                </h3>
                <p className="text-xs text-indigo-600 font-medium">Campaign Manager</p>
              </div>
            </div>

            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-4 mb-2">
              Campaign Management
            </div>
            <nav className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={getLinkClass(item.to)}
                  >
                    <Icon size={18} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 p-4 md:p-8 overflow-x-hidden max-w-full">{children}</main>
      </div>
    </div>
  );
};
