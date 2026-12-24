import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminLayout } from './layouts/AdminLayout';
import { LoginPage } from './pages/LoginPage';
import { CampaignDashboardPage } from './pages/CampaignDashboardPage';
import { CreateCampaignPage } from './pages/CreateCampaignPage';
import { MessageTemplatesPage } from './pages/MessageTemplatesPage';
import { AudienceManagementPage } from './pages/AudienceManagementPage';
import { CampaignHistoryPage } from './pages/CampaignHistoryPage';
import { CampaignReportPage } from './pages/CampaignReportPage';
import { CommunicationSettingsPage } from './pages/CommunicationSettingsPage';
import { ButtonRepliesPage } from './pages/ButtonRepliesPage';
import { ImportExcelPage } from './pages/ImportExcelPage';
import { MessageReportPage } from './pages/MessageReportPage';

const ProtectedAdminRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, token, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Verifying session...
      </div>
    );
  }
  if (!token || !user) {
    return <Navigate to="/admin/login" replace />;
  }
  return <AdminLayout>{children}</AdminLayout>;
};

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster position="top-right" />
        <Routes>
          <Route path="/admin/login" element={<LoginPage />} />
          <Route
            path="/admin/campaigns/dashboard"
            element={
              <ProtectedAdminRoute>
                <CampaignDashboardPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/campaigns/create"
            element={
              <ProtectedAdminRoute>
                <CreateCampaignPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/campaigns/templates"
            element={
              <ProtectedAdminRoute>
                <MessageTemplatesPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/campaigns/button-replies"
            element={
              <ProtectedAdminRoute>
                <ButtonRepliesPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/campaigns/audience"
            element={
              <ProtectedAdminRoute>
                <AudienceManagementPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/campaigns/history"
            element={
              <ProtectedAdminRoute>
                <CampaignHistoryPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/campaigns/:id/report"
            element={
              <ProtectedAdminRoute>
                <CampaignReportPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/campaigns/settings"
            element={
              <ProtectedAdminRoute>
                <CommunicationSettingsPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/import"
            element={
              <ProtectedAdminRoute>
                <ImportExcelPage />
              </ProtectedAdminRoute>
            }
          />
          <Route
            path="/admin/message-report"
            element={
              <ProtectedAdminRoute>
                <MessageReportPage />
              </ProtectedAdminRoute>
            }
          />
          <Route path="*" element={<Navigate to="/admin/campaigns/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
