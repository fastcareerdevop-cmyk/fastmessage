export interface AdminUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
}

export type ChannelType = 'whatsapp' | 'email';

export type AudienceSourceKey =
  | 'all_students'
  | 'registered_student'
  | 'enrolled_student'
  | 'job_candidates'
  | 'new_inquiries'
  | 'existing_customers'
  | 'custom_audience'
  | 'order_list'
  | 'ca_data'
  | 'download_data'
  | 'excel_upload';

export interface ColumnFilter {
  values?: string[];
  text?: string;
  from?: string | number;
  to?: string | number;
}
// Table, then column.
export type TableFilters = Partial<Record<AudienceSourceKey, Record<string, ColumnFilter>>>;

export interface TableFields {
  key: AudienceSourceKey;
  label: string;
  // City and State also offer places nobody in the table is from; the first inData values are in the table.
  fields: Array<{ key: string; label: string; kind: 'text' | 'choice' | 'number' | 'date'; values: string[]; inData?: number }>;
}

export interface AudienceFilterCriteria {
  excelUploadId?: string;
  tableFilters?: TableFilters;
  audienceSources: AudienceSourceKey[];
  course: string;
  enrollment: string;
  orderDate: string;
  startDate: string;
  endDate: string;
  lectureBooking: string;
  studentName: string;
  mobile: string;
  city: string;
  cities: string[];
  attempt: string;
  search: string;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  page: number;
  limit: number;
}

export const DEFAULT_FILTER_CRITERIA: AudienceFilterCriteria = {
  audienceSources: ['all_students'],
  course: 'All Courses',
  enrollment: 'All',
  orderDate: 'All Dates',
  startDate: '',
  endDate: '',
  lectureBooking: 'All',
  studentName: '',
  mobile: '',
  city: '',
  cities: [],
  attempt: 'All Attempts',
  search: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
  page: 1,
  limit: 10,
};

export interface AudienceRecord {
  contactKey: string;
  studentId: string | null;
  registrationId: string | null;
  studentName: string;
  email: string | null;
  mobile: string | null;
  course: string | null;
  enrollmentStatus: string;
  orderId: string | null;
  orderDate: string | null;
  lectureBooking: string;
  city: string | null;
  attempt: string | null;
  sources: string[];
  whatsappConsent: boolean;
  emailConsent: boolean;
  whatsappOptOut: boolean;
  emailOptOut: boolean;
  doNotSend?: boolean;
  otherNames?: string[];
  otherCities?: string[];
  hasValidMobile: boolean;
  hasValidEmail: boolean;
}

export interface AudienceSourceMeta {
  key: AudienceSourceKey;
  label: string;
  count: number;
}

export interface FilterMetadata {
  hasAttempts?: boolean;
  courses: string[];
  cities: string[];
  enrollmentOptions: string[];
  orderDateOptions: string[];
  lectureBookingOptions: string[];
  attemptOptions: string[];
  audienceSources: AudienceSourceMeta[];
}

export interface MessageTemplate {
  id: string;
  name: string;
  channel: ChannelType;
  category: string;
  subject: string | null;
  messageBody: string;
  htmlBody: string | null;
  attachments: Array<{ filename: string; url: string; mimeType?: string }> | null;
  providerTemplateId: string | null;
  whatsappTemplateName: string | null;
  whatsappLanguage: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignPreviewItem {
  contactKey: string;
  studentId: string | null;
  studentName: string;
  course: string | null;
  city: string | null;
  mobile: string | null;
  email: string | null;
  registrationId: string | null;
  orderId: string | null;
  enrollmentStatus: string | null;
  eligible: boolean;
  ineligibleReason: string | null;
  subject: string | null;
  messageContent: string;
}

export interface CampaignPreview {
  campaignId?: string;
  campaignName?: string;
  channel: ChannelType;
  template: MessageTemplate;
  totalFilteredStudents: number;
  selectedStudents: number;
  validMobileNumbers: number;
  validEmailAddresses: number;
  missingContactDetails: number;
  ineligibleRecipients: number;
  eligibleRecipients: number;
  samplePreviews: CampaignPreviewItem[];
}

export interface Campaign {
  id: string;
  campaignName: string;
  channel: ChannelType;
  templateId: string | null;
  template?: { id: string; name: string; category?: string } | null;
  audienceSource: AudienceSourceKey[];
  filterCriteria: AudienceFilterCriteria;
  selectionMode: 'all_filtered' | 'manual';
  totalRecipients: number;
  sentCount: number;
  deliveredCount: number;
  failedCount: number;
  pendingCount: number;
  campaignStatus: string;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface CampaignRecipient {
  id: string;
  campaignId: string;
  contactKey: string;
  studentId: string | null;
  studentName: string;
  email: string | null;
  mobile: string | null;
  course: string | null;
  city: string | null;
  registrationId: string | null;
  orderId: string | null;
  enrollmentStatus: string | null;
  messageSubject: string | null;
  messageContent: string;
  deliveryStatus: string;
  providerMessageId: string | null;
  errorMessage: string | null;
  retryCount: number;
  sentAt: string | null;
  deliveredAt: string | null;
  buttonClick?: { button: string; at: string } | null;
}

export interface DashboardStats {
  kpis: {
    totalCampaigns: number;
    totalRecipients: number;
    whatsappMessagesSent: number;
    emailsSent: number;
    deliveredMessages: number;
    failedMessages: number;
    pendingMessages: number;
  };
  channelSummary: {
    whatsapp: { campaigns: number; sent: number; delivered: number; failed: number };
    email: { campaigns: number; sent: number; delivered: number; failed: number };
  };
  statusBreakdown: Record<string, number>;
  dateReports: Array<{
    date: string;
    whatsapp: number;
    email: number;
    delivered: number;
    failed: number;
  }>;
  recentCampaigns: Campaign[];
}

export interface CommunicationSettings {
  providerLocked: boolean;
  whatsappBusinessAccountId: string;
  whatsappPhoneNumberId: string;
  whatsappAccessTokenMasked: string;
  hasWhatsappAccessToken: boolean;
  whatsappApiVersion: string;
  whatsappProvider: string;
  whatsappRateLimitPerSec: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpPasswordMasked: string;
  hasSmtpPassword: boolean;
  senderName: string;
  senderEmail: string;
  emailRateLimitPerSec: number;
}
