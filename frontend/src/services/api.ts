import axios from 'axios';
import type {
  AdminUser,
  AudienceFilterCriteria,
  AudienceRecord,
  Campaign,
  CampaignPreview,
  CampaignRecipient,
  CommunicationSettings,
  DashboardStats,
  FilterMetadata,
  MessageTemplate,
  TableFields,
} from '../types/campaign';

// Vercel forwards /api to Render. Keep browser requests on the login page's origin.
const API_BASE = import.meta.env.PROD ? '/api' : (import.meta.env.VITE_API_URL?.trim() || '/api');

export const apiClient = axios.create({
  baseURL: API_BASE,
  timeout: 90000,
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('fastmessage_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !window.location.pathname.includes('/admin/login')) {
      localStorage.removeItem('fastmessage_token');
      localStorage.removeItem('fastmessage_user');
      window.location.href = '/admin/login';
    }
    return Promise.reject(err);
  }
);

export type LoginSession = { otpRequired?: false; token: string; user: AdminUser };
// The password was right; the code sent to this address finishes the login.
export type LoginStep = { otpRequired: true; step: string; email: string; sent: boolean; resendIn: number };

export const authApi = {
  async login(email: string, password: string) {
    const res = await apiClient.post<LoginSession | LoginStep>('/auth/login', { email, password });
    return res.data;
  },
  async verifyLogin(step: string, otp: string) {
    const res = await apiClient.post<LoginSession>('/auth/login/verify', { step, otp });
    return res.data;
  },
  async me() {
    const res = await apiClient.get<{ success: boolean; user: AdminUser }>('/auth/me');
    return res.data.user;
  },
  // Emails the signed-in admin the code for one Excel download.
  async sendExportOtp() {
    const res = await apiClient.post<{ email: string; sent: boolean; resendIn: number }>('/auth/export-otp');
    return res.data;
  },
};

export interface ButtonRule {
  id: string;
  name: string;
  enabled: boolean;
  templateName: string;
  buttonText: string;
  replyType: 'text' | 'template';
  text?: string;
  templateId?: string;
  values?: Record<string, string>;
  headerUrl?: string;
}

export const campaignApi = {
  async getDashboard(): Promise<DashboardStats> {
    const res = await apiClient.get<{ success: boolean } & DashboardStats>('/campaigns/dashboard');
    return res.data;
  },

  async getAudienceMeta(): Promise<FilterMetadata> {
    const res = await apiClient.get<{ success: boolean; meta: FilterMetadata }>(
      '/campaigns/audience/meta'
    );
    return res.data.meta;
  },

  async getTableFields(tables: string[], uploadId?: string): Promise<TableFields[]> {
    const res = await apiClient.get<{ success: boolean; tables: TableFields[] }>('/campaigns/audience/table-fields', {
      params: { tables: tables.join(','), uploadId },
    });
    return res.data.tables;
  },

  async getAudience(params?: Partial<AudienceFilterCriteria>) {
    const res = await apiClient.get<{
      success: boolean;
      items: AudienceRecord[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      meta: FilterMetadata;
    }>('/campaigns/audience', {
      params: {
        ...params,
        audienceSources: params?.audienceSources?.join(','),
      },
    });
    return res.data;
  },

  async filterAudience(criteria: Partial<AudienceFilterCriteria>) {
    const res = await apiClient.post<{
      success: boolean;
      items: AudienceRecord[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>('/campaigns/audience/filter', criteria);
    return res.data;
  },

  async exportAudienceExcel(payload: {
    otp: string;
    filterCriteria: Partial<AudienceFilterCriteria>;
    selectionMode: 'all_filtered' | 'manual';
    selectedContactKeys?: string[];
    excludedContactKeys?: string[];
  }) {
    const res = await apiClient.post('/campaigns/audience/export', payload, {
      responseType: 'blob',
    }).catch(async (err) => {
      // A refusal also arrives as a file; read the reason out of it.
      if (err.response?.data instanceof Blob) {
        err.response.data = await err.response.data.text().then(JSON.parse).catch(() => undefined);
      }
      throw err;
    });
    return res.data as Blob;
  },

  async recordConsent(payload: {
    filterCriteria: Partial<AudienceFilterCriteria>;
    selectionMode: 'all_filtered' | 'manual';
    selectedContactKeys?: string[];
    excludedContactKeys?: string[];
  }) {
    const res = await apiClient.post<{ recorded: number; optedOut: number; invalidMobile: number }>(
      '/campaigns/audience/consent', { ...payload, confirmed: true }, { timeout: 110000 });
    return res.data;
  },

  async deleteAudience(payload: {
    expected: number;
    filterCriteria: Partial<AudienceFilterCriteria>;
    selectionMode: 'all_filtered' | 'manual';
    selectedContactKeys?: string[];
    excludedContactKeys?: string[];
  }) {
    const res = await apiClient.post<{ deleted: number; rows: number }>('/campaigns/audience/delete', payload, { timeout: 110000 });
    return res.data;
  },

  async editPerson(payload: { contactKey: string; audienceSources: string[]; changes: Record<string, string | boolean> }) {
    await apiClient.put('/campaigns/audience/person', payload, { timeout: 60000 });
  },

  async updatePreference(payload: {
    contactKey: string;
    studentId?: string | null;
    whatsappConsent?: boolean;
    emailConsent?: boolean;
    whatsappOptOut?: boolean;
    emailOptOut?: boolean;
  }) {
    const res = await apiClient.put('/campaigns/audience/preferences', payload);
    return res.data;
  },

  async getButtonRules(): Promise<{ rules: ButtonRule[]; webhookReady: boolean }> {
    const res = await apiClient.get<{ success: boolean; rules: ButtonRule[]; webhookReady: boolean }>('/campaigns/button-rules');
    return res.data;
  },

  async saveButtonRules(rules: ButtonRule[]): Promise<ButtonRule[]> {
    const res = await apiClient.put<{ success: boolean; rules: ButtonRule[] }>('/campaigns/button-rules', { rules });
    return res.data.rules;
  },

  async getTeleobiFlows(): Promise<{ flows?: Array<{ id: string; name: string; status: string; saved?: boolean }>; error?: string; apiError?: string }> {
    const res = await apiClient.get('/campaigns/teleobi/flows', { timeout: 60000 });
    return res.data;
  },

  async saveTeleobiFlows(flows: Array<{ id: string; name: string }>): Promise<Array<{ id: string; name: string }>> {
    const res = await apiClient.put<{ success: boolean; flows: Array<{ id: string; name: string }> }>('/campaigns/teleobi/saved-flows', { flows });
    return res.data.flows;
  },

  async findFlowStarts(): Promise<{ tapsThatStartedAFlow: number; learned: { exact: Record<string, string>; pattern: string } }> {
    const res = await apiClient.post('/campaigns/teleobi/flow-starts', {}, { timeout: 180000 });
    return res.data;
  },

  async checkTeleobiButtons(mobile: string): Promise<unknown> {
    const res = await apiClient.post('/campaigns/teleobi/button-check', { mobile }, { timeout: 90000 });
    return res.data;
  },

  async getButtonActivity(): Promise<any[]> {
    const res = await apiClient.get<{ success: boolean; logs: any[] }>('/campaigns/button-rules/activity');
    return res.data.logs;
  },

  async getTemplates(channel?: string): Promise<MessageTemplate[]> {
    const res = await apiClient.get<{ success: boolean; templates: MessageTemplate[] }>(
      '/campaigns/templates',
      { params: channel ? { channel } : undefined }
    );
    return res.data.templates;
  },

  // Pulls every approved Teleobi template into the local list (creates or updates only synced rows).
  async syncTeleobiTemplates(): Promise<{ created: number; updated: number; unchanged: number; found: number; warnings: string[] }> {
    const res = await apiClient.post('/campaigns/templates/sync-teleobi');
    return res.data;
  },

  // Last campaign's {{n}} values for this template (fast, database only).
  async getTemplateLastValues(id: string): Promise<{ lastValues: Record<string, string>; lastUsedAt?: string }> {
    const res = await apiClient.get(`/campaigns/templates/${id}/last-values`);
    return { lastValues: res.data.lastValues || {}, lastUsedAt: res.data.lastUsedAt };
  },

  // Teleobi "Variable Samples" for this template (live; may take a few seconds).
  async getTemplateSamples(id: string): Promise<Record<string, string>> {
    const res = await apiClient.get(`/campaigns/templates/${id}/samples`, { timeout: 45000 });
    return res.data.samples || {};
  },

  async createTemplate(payload: Partial<MessageTemplate>): Promise<MessageTemplate> {
    const res = await apiClient.post<{ success: boolean; template: MessageTemplate }>(
      '/campaigns/templates',
      payload
    );
    return res.data.template;
  },

  async updateTemplate(id: string, payload: Partial<MessageTemplate>): Promise<MessageTemplate> {
    const res = await apiClient.put<{ success: boolean; template: MessageTemplate }>(
      `/campaigns/templates/${id}`,
      payload
    );
    return res.data.template;
  },

  async deleteTemplate(id: string): Promise<void> {
    await apiClient.delete(`/campaigns/templates/${id}`);
  },

  async uploadAttachment(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    const res = await apiClient.post<{
      success: boolean;
      attachment: { filename: string; url: string; mimeType: string };
    }>('/campaigns/templates/upload-attachment', formData);
    return res.data.attachment;
  },

  async previewDraft(payload: {
    channel: 'whatsapp' | 'email';
    templateId: string;
    audienceSources?: string[];
    filterCriteria: Partial<AudienceFilterCriteria>;
    selectionMode: 'all_filtered' | 'manual';
    selectedContactKeys?: string[];
    excludedContactKeys?: string[];
  }): Promise<CampaignPreview> {
    const res = await apiClient.post<{ success: boolean; preview: CampaignPreview }>(
      '/campaigns/preview',
      payload
    );
    return res.data.preview;
  },

  async createCampaign(payload: {
    campaignName: string;
    channel: 'whatsapp' | 'email';
    templateId: string;
    audienceSources?: string[];
    filterCriteria: Partial<AudienceFilterCriteria>;
    selectionMode: 'all_filtered' | 'manual';
    selectedContactKeys?: string[];
    excludedContactKeys?: string[];
  }): Promise<Campaign> {
    const res = await apiClient.post<{ success: boolean; campaign: Campaign }>(
      '/campaigns',
      payload
    );
    return res.data.campaign;
  },

  async previewCampaign(id: string): Promise<CampaignPreview> {
    const res = await apiClient.post<{ success: boolean; preview: CampaignPreview }>(
      `/campaigns/${id}/preview`
    );
    return res.data.preview;
  },

  async sendCampaign(id: string, scheduledAt?: string): Promise<Campaign> {
    const res = await apiClient.post<{ success: boolean; campaign: Campaign }>(
      `/campaigns/${id}/send`,
      scheduledAt ? { scheduledAt } : {}
    );
    return res.data.campaign;
  },

  async pauseCampaign(id: string): Promise<Campaign> {
    const res = await apiClient.post<{ success: boolean; campaign: Campaign }>(
      `/campaigns/${id}/pause`
    );
    return res.data.campaign;
  },

  async resumeCampaign(id: string): Promise<Campaign> {
    const res = await apiClient.post<{ success: boolean; campaign: Campaign }>(
      `/campaigns/${id}/resume`
    );
    return res.data.campaign;
  },

  async retryCampaign(id: string) {
    const res = await apiClient.post<{
      success: boolean;
      retriedCount: number;
      campaign: Campaign;
    }>(`/campaigns/${id}/retry`);
    return res.data;
  },

  async listCampaigns(params?: {
    channel?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const res = await apiClient.get<{
      success: boolean;
      items: Campaign[];
      total: number;
      page: number;
      limit: number;
      totalPages: number;
    }>('/campaigns', { params });
    return res.data;
  },

  async getCampaignReport(
    id: string,
    params?: { status?: string; search?: string; page?: number; limit?: number }
  ) {
    const res = await apiClient.get<{
      success: boolean;
      campaign: Campaign;
      recipients: CampaignRecipient[];
      buttonClicks?: { total: number; byButton: Record<string, number> };
      pagination: { total: number; page: number; limit: number; totalPages: number };
      logs: Array<{ id: string; eventType: string; response: unknown; createdAt: string }>;
    }>(`/campaigns/${id}/report`, { params });
    return res.data;
  },

  async getSettings(): Promise<CommunicationSettings> {
    const res = await apiClient.get<{ success: boolean; settings: CommunicationSettings }>(
      '/campaigns/settings'
    );
    return res.data.settings;
  },

  async updateSettings(payload: Record<string, unknown>): Promise<CommunicationSettings> {
    const res = await apiClient.put<{ success: boolean; settings: CommunicationSettings }>(
      '/campaigns/settings',
      payload
    );
    return res.data.settings;
  },

  async testEmailSettings() {
    const res = await apiClient.post<{ success: boolean; ok: boolean; message: string }>(
      '/campaigns/settings/test-email'
    );
    return res.data;
  },

  async testWhatsappSettings() {
    const res = await apiClient.post<{ success: boolean; ok: boolean; message: string }>(
      '/campaigns/settings/test-whatsapp'
    );
    return res.data;
  },
};
