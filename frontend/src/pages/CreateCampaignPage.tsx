import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MessageCircle,
  Mail,
  Check,
  Plus,
  Eye,
  Edit3,
  ChevronRight,
  ChevronLeft,
  Send,
  Calendar,
  AlertTriangle,
  Users,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient, campaignApi } from '../services/api';
import {
  AudienceFilterCriteria,
  AudienceSourceKey,
  CampaignPreview,
  ChannelType,
  DEFAULT_FILTER_CRITERIA,
  FilterMetadata,
  MessageTemplate,
} from '../types/campaign';
import { ExcelAudience, type ExcelFile } from '../components/ExcelAudience';
import { StatusBadge } from '../components/StatusBadge';
import { TemplateModal } from '../components/TemplateModal';
import {
  AudienceFilterPanel,
  AudienceSelectionState,
} from '../components/AudienceFilterPanel';

const WIZARD_STEPS = [
  { id: 1, title: 'Select Channel' },
  { id: 2, title: 'Select Template' },
  { id: 3, title: 'Select Audience' },
  { id: 4, title: 'Apply Filters' },
  { id: 5, title: 'Preview Campaign' },
  { id: 6, title: 'Confirm & Send' },
];

// Pick a student field for {{n}} from the words right before it (e.g. "Hi {{1}}" → name).
function guessStudentField(body: string, slot: string, sample?: string): string {
  const at = body.search(new RegExp('\\{\\{\\s*' + slot + '\\s*\\}\\}'));
  if (at < 0) return '';
  const before = body.slice(Math.max(0, body.lastIndexOf('\n', at - 1) + 1), at).replace(/\{\{[^}]*\}\}/g, '');
  const rules: Array<[RegExp, string]> = [
    [/\b(hi|hello|hey|dear)\b[\s,]*$/i, 'student_name'],
    [/\bname\s*[:\-]?\s*$/i, 'student_name'],
    [/\border\s*(id|no\.?|number)\s*[:#\-]*\s*$/i, 'order_id'],
    [/\b(registration|reg\.?)\s*(id|no\.?|number)?\s*[:#\-]*\s*$/i, 'registration_id'],
    [/\bcourse\s*[:\-]?\s*$/i, 'course'],
    [/\bcity\s*[:\-]?\s*$/i, 'city'],
  ];
  for (const [re, field] of rules) if (re.test(before)) return '{{' + field + '}}';
  const label = sample?.match(/^(order\s*id\s*[:#]?\s*#?)\s*\S+$/i);
  return label ? label[1] + '{{order_id}}' : '';
}

// Step 3 offers only the tables filled on the Import Excel page.
const CAMPAIGN_SOURCES: AudienceSourceKey[] = ['order_list', 'ca_data', 'download_data'];

export const CreateCampaignPage: React.FC = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);

  // Step 1: Channel
  const [channel, setChannel] = useState<ChannelType>('whatsapp');

  // Step 2: Template
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<MessageTemplate | null>(null);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [templateModalMode, setTemplateModalMode] = useState<'create' | 'edit' | 'view'>('create');
  const [editingTemplate, setEditingTemplate] = useState<MessageTemplate | null>(null);

  // Step 3 & 4: Audience & Filters
  const [meta, setMeta] = useState<FilterMetadata | null>(null);
  const [criteria, setCriteria] = useState<AudienceFilterCriteria>({ ...DEFAULT_FILTER_CRITERIA, audienceSources: [] });
  const [selection, setSelection] = useState<AudienceSelectionState>({
    selectionMode: 'all_filtered',
    selectedContactKeys: [],
    excludedContactKeys: [],
  });
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [filtersApplied, setFiltersApplied] = useState(false);
  const [excelFile, setExcelFile] = useState<ExcelFile | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);

  // Step 5: Preview
  const [preview, setPreview] = useState<CampaignPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);

  // Step 6: Confirm & Send
  const [campaignName, setCampaignName] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'now' | 'later'>('now');
  const [scheduledAt, setScheduledAt] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [syncingTemplates, setSyncingTemplates] = useState(false);
  const [syncProblem, setSyncProblem] = useState('');
  const fetchTeleobiTemplates = async () => {
    setSyncingTemplates(true);
    setSyncProblem('');
    try {
      const r = await campaignApi.syncTeleobiTemplates();
      if (!r.found) setSyncProblem(r.warnings?.[0] || 'Teleobi has no approved templates for this WhatsApp account.');
      await loadTemplatesForChannel('whatsapp');
    } catch (error: any) {
      setSyncProblem(error?.response?.data?.message || 'Could not reach Teleobi. Try again.');
    } finally {
      setSyncingTemplates(false);
    }
  };

  const loadTemplatesForChannel = async (ch: ChannelType) => {
    setLoadingTemplates(true);
    try {
      const list = await campaignApi.getTemplates(ch);
      setTemplates(list);
      if (selectedTemplate && selectedTemplate.channel !== ch) {
        setSelectedTemplate(null);
      }
    } catch {
      toast.error('Failed to load templates');
    } finally {
      setLoadingTemplates(false);
    }
  };

  useEffect(() => {
    loadTemplatesForChannel(channel);
  }, [channel]);

  useEffect(() => {
    campaignApi
      .getAudienceMeta()
      .then(setMeta)
      .catch(() => {});
  }, []);

  const toggleAudienceSource = (key: AudienceSourceKey) => {
    // An uploaded file is used alone, so it and the tables replace each other.
    const chosen: AudienceSourceKey[] = criteria.audienceSources.filter((s) => s !== 'excel_upload');
    chooseSources(chosen.includes(key) ? chosen.filter((s) => s !== key) : [...chosen, key]);
  };

  const chooseSources = (audienceSources: AudienceSourceKey[], excelUploadId?: string) => {
    setCriteria({ ...criteria, audienceSources, excelUploadId, tableFilters: {}, page: 1 });
    // Filters and ticks belong to the old choice of tables.
    setFiltersApplied(false);
    setSelection({ selectionMode: 'all_filtered', selectedContactKeys: [], excludedContactKeys: [] });
  };

  const loadCampaignPreview = async () => {
    if (!selectedTemplate) {
      toast.error('Please select a message template first');
      return false;
    }
    setLoadingPreview(true);
    try {
      const res = await campaignApi.previewDraft({
        channel,
        templateId: selectedTemplate.id,
        audienceSources: criteria.audienceSources,
        filterCriteria: campaignFields,
        selectionMode: selection.selectionMode,
        selectedContactKeys: selection.selectedContactKeys,
        excludedContactKeys: selection.excludedContactKeys,
      });
      setPreview(res);
      if (channel === 'whatsapp' && !res.eligibleRecipients) {
        toast.error('No eligible WhatsApp recipients. Check the mobile number and consent under each selected contact.');
        return false;
      }
      setPreviewIndex(0);
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to generate campaign preview');
      return false;
    } finally {
      setLoadingPreview(false);
    }
  };

  const totalSelectedCount =
    selection.selectionMode === 'all_filtered'
      ? Math.max(0, filteredTotal - selection.excludedContactKeys.length)
      : selection.selectedContactKeys.length;

  const goNext = async () => {
    if (step === 2 && !selectedTemplate) {
      toast.error('Please select a template before continuing');
      return;
    }
    // With no list chosen the server would use All Students.
    if (step === 3 && excelBusy) {
      toast.error('Wait for the Excel upload to finish');
      return;
    }
    if (step === 3 && criteria.audienceSources.length === 0) {
      toast.error('Please select at least one table or upload an Excel');
      return;
    }
    if (step === 4) {
      if (!filtersApplied) {
        toast.error('Press Apply Filters first, then check the list');
        return;
      }
      const missing = slots.filter(k => !templateValues[k]?.trim() && !sheetSlots.has(k));
      if (headerFormat && !templateValues.header?.trim() && !sheetSlots.has('header')) {
        toast.error('This template needs a header ' + headerFormat.toLowerCase() + '. Add it under Template values.');
        return;
      }
      if (channel === 'whatsapp' && buttonFlow === 'manual') {
        toast.error('Save the new Teleobi flow to the list first, or choose another Button flow');
        return;
      }
      if (templateValues.header?.trim() && !/^https:\/\/\S+$/i.test(templateValues.header.trim())) {
        toast.error('Header link must start with https:// and have no spaces');
        return;
      }
      if (missing.length) {
        toast.error('Fill the template value for ' + missing.map(k => '{{' + k + '}}').join(', '));
        return;
      }
      if (totalSelectedCount === 0) {
        toast.error('Please select at least one recipient');
        return;
      }
      const ok = await loadCampaignPreview();
      if (!ok) return;
    }
    if (step === 5 && !campaignName.trim()) {
      const defaultName = `${selectedTemplate?.name || 'Campaign'} (${new Date().toLocaleDateString('en-IN')})`;
      setCampaignName(defaultName);
    }
    setStep((s) => Math.min(6, s + 1));
  };

  const [amount, setAmount] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [date, setDate] = useState(new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }));
  const [lastInbound, setLastInbound] = useState('');
  // Teleobi templates keep {{1}}…{{n}}; the admin fills each one for this campaign.
  const slots = selectedTemplate?.channel === 'whatsapp'
    ? Array.from(new Set(Array.from(selectedTemplate.messageBody.matchAll(/\{\{\s*(\d+)\s*\}\}/g), m => String(Number(m[1])))))
        .sort((a, b) => Number(a) - Number(b))
    : [];
  const [templateValues, setTemplateValues] = useState<Record<string, string>>({});
  const [samplesNote, setSamplesNote] = useState('');
  // What runs after the student taps a button: '' = whatever the Teleobi template already has,
  // 'tb:<id>' = a Teleobi flow, 'our:<start template>' = a flow from our Button Replies page.
  const [buttonFlow, setButtonFlow] = useState('');
  // Teleobi's API does not list flows, so the admin can paste a flow ID from Teleobi instead.
  const [manualFlowId, setManualFlowId] = useState('');
  const [manualFlowName, setManualFlowName] = useState('');
  const [flowSaveMsg, setFlowSaveMsg] = useState('');
  // A flow chosen for one template must not carry over to the next one.
  useEffect(() => { setButtonFlow(''); setFlowSaveMsg(''); }, [selectedTemplate?.id]);
  // Keyword typed for the chosen saved flow; null until edited.
  const [keywordEdit, setKeywordEdit] = useState<{ id: string; text: string } | null>(null);
  const manualFlowValid = /^[a-zA-Z0-9_-]{1,64}$/.test(manualFlowId.trim());
  const [flowOptions, setFlowOptions] = useState<{ teleobi: Array<{ id: string; name: string; status: string; saved?: boolean }>; ours: string[]; note: string }>(
    { teleobi: [], ours: [], note: '' });
  useEffect(() => {
    if (channel !== 'whatsapp') return;
    let active = true;
    Promise.all([
      campaignApi.getTeleobiFlows().catch(() => ({ error: 'Could not load Teleobi flows' } as { flows?: any[]; error?: string })),
      campaignApi.getButtonRules().catch(() => ({ rules: [] as any[], webhookReady: false })),
    ]).then(([tb, ours]) => {
      if (!active) return;
      const starts = Array.from(new Set(ours.rules.filter(r => r.enabled).map(r => r.templateName).filter(Boolean))) as string[];
      setFlowOptions({ teleobi: tb.flows || [], ours: starts, note: tb.error ? 'Could not load saved flows: ' + tb.error : tb.flows?.length ? ''
        : 'No Teleobi flows saved yet. Pick "Add a Teleobi flow" and save each published flow once.' });
    });
    return () => { active = false; };
  }, [channel]);
  // IMAGE / VIDEO / DOCUMENT when the Teleobi template has a media header.
  const [headerFormat, setHeaderFormat] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const uploadHeaderImage = async (file: File) => {
    setUploadingImage(true);
    try {
      let image: Blob = file;
      // WhatsApp takes only JPG or PNG under 5 MB, so convert anything else.
      if (!/^image\/(jpeg|png)$/.test(file.type) || file.size > 4.5 * 1024 * 1024) {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const draw = canvas.getContext('2d')!;
        draw.fillStyle = '#fff';
        draw.fillRect(0, 0, canvas.width, canvas.height);
        draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        image = await new Promise<Blob>((ok, no) => canvas.toBlob(b => (b ? ok(b) : no(new Error('empty'))), 'image/jpeg', 0.88));
      }
      const form = new FormData();
      form.append('file', image, 'header');
      const { data } = await apiClient.post<{ path: string }>('/media', form);
      setTemplateValues(v => ({ ...v, header: window.location.origin + data.path, header_format: 'IMAGE' }));
      toast.success('Image added');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'This image could not be uploaded. Choose a JPG or PNG.');
    } finally {
      setUploadingImage(false);
    }
  };
  // Prefill each box with Teleobi's Variable Samples; the admin can still change them.
  useEffect(() => {
    setTemplateValues({});
    setSamplesNote('');
    setHeaderFormat('');
    const id = selectedTemplate?.id;
    if (!id || selectedTemplate?.channel !== 'whatsapp') return;
    let active = true;
    const body = selectedTemplate?.messageBody || '';
    const source: Record<string, 'last' | 'field' | 'sample'> = {};
    const fill = (k: string, value: string, from: 'last' | 'field' | 'sample') => {
      if (!value?.trim() || source[k]) return;
      source[k] = from;
      setTemplateValues(prev => (prev[k]?.trim() ? prev : { ...prev, [k]: value }));
    };
    const describe = (loadingSamples: boolean) => {
      const count = (f: string) => slots.filter(k => source[k] === f).length;
      const parts = [
        count('last') && `${count('last')} from your last campaign`,
        count('field') && `${count('field')} matched to student fields`,
        count('sample') && `${count('sample')} Teleobi samples (same for every student — check them)`,
      ].filter(Boolean);
      const empty = slots.filter(k => !source[k]).length;
      if (!slots.length && !parts.length) { setSamplesNote(''); return; }
      setSamplesNote((parts.length ? 'Filled: ' + parts.join(' · ') : 'Nothing filled yet') +
        (loadingSamples && empty ? ` · loading Teleobi samples for ${empty} more…`
          : empty ? ` · ${empty} empty. Fill them once; next time they come back.` : '.'));
    };
    // 1. Last campaign + student-field guesses: instant.
    setSamplesNote('Loading saved values…');
    campaignApi.getTemplateLastValues(id)
      .catch(() => ({ lastValues: {} as Record<string, string> }))
      .then(({ lastValues }) => {
        if (!active) return;
        for (const k of slots) fill(k, lastValues[k], 'last');
        for (const k of slots) fill(k, guessStudentField(body, k), 'field');
        if (lastValues.header) {
          // Only a suggestion: a link from the last campaign does not prove the template has a header.
          fill('header_format', lastValues.header_format || 'IMAGE', 'last');
          fill('header', lastValues.header, 'last');
        }
        describe(true);
        // 2. Teleobi samples for whatever is still empty (and to learn about a media header).
        return campaignApi.getTemplateSamples(id)
          .catch(() => ({} as Record<string, string>))
          .then(samples => {
            if (!active) return;
            for (const k of slots) if (!source[k]) {
              const guess = guessStudentField(body, k, samples[k]);
              fill(k, guess || samples[k], guess ? 'field' : 'sample');
            }
            if (samples.header_format) {
              setHeaderFormat(prev => prev || samples.header_format);
              fill('header_format', samples.header_format, 'sample');
              fill('header', samples.header, 'sample');
            }
            describe(false);
          });
      });
    return () => { active = false; };
  }, [selectedTemplate?.id]);
  // Per-student values from an Excel/CSV sheet: one row per mobile, columns 1…n.
  const [sheetValues, setSheetValues] = useState<Record<string, Record<string, string>> | null>(null);
  const [sheetNote, setSheetNote] = useState('');
  useEffect(() => { setSheetValues(null); setSheetNote(''); }, [selectedTemplate?.id]);
  const sheetSlots = new Set(sheetValues ? Object.values(sheetValues).flatMap(r => Object.keys(r)) : []);
  const toMobileKey = (raw: unknown) => {
    const d = String(raw ?? '').replace(/\D/g, '');
    if (d.length === 10) return '91' + d;
    if (d.length === 11 && d.startsWith('0')) return '91' + d.slice(1);
    return d.length >= 10 && d.length <= 15 ? d : '';
  };
  const loadSheet = async (file: File) => {
    try {
      const XLSX = await import('xlsx');
      const book = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets[book.SheetNames[0]], { defval: '', raw: false });
      const headers = Object.keys(rows[0] || {});
      const mobileCol = headers.find(h => /mobile|phone|number|contact/i.test(h));
      const slotCols = headers.map(h => [h, h.replace(/[{}\s]/g, '')] as const)
        .filter(([, k]) => /^\d+$/.test(k) && slots.includes(String(Number(k))))
        .map(([h, k]) => [h, String(Number(k))] as const);
      const headerCol = headers.find(h => /^(header|image|media|video|document)/i.test(h.trim()));
      if (headerCol) slotCols.push([headerCol, 'header'] as const);
      if (!mobileCol || !slotCols.length) {
        setSheetValues(null);
        setSheetNote('Sheet needs a "mobile" column and columns named 1, 2, 3… (or "header" for the image link).');
        return;
      }
      const map: Record<string, Record<string, string>> = {};
      let skipped = 0;
      for (const row of rows) {
        const key = toMobileKey(row[mobileCol]);
        if (!key) { skipped++; continue; }
        const values: Record<string, string> = {};
        for (const [h, k] of slotCols) {
          const v = String(row[h] ?? '').trim();
          if (v) values[k] = v.slice(0, 1000);
        }
        map[key] = values;
      }
      setSheetValues(map);
      setSheetNote(`Loaded ${Object.keys(map).length} students for ${slotCols.map(([, k]) => k === 'header' ? 'header link' : '{{' + k + '}}').join(', ')}` +
        (skipped ? ` · ${skipped} rows skipped (no valid mobile)` : '') + '. Sheet values replace the boxes for those students.');
    } catch {
      setSheetValues(null);
      setSheetNote('Could not read this file. Use .xlsx or .csv.');
    }
  };
  const downloadSheetTemplate = async () => {
    const XLSX = await import('xlsx');
    const cols = [...slots, 'header'];
    const sheet = XLSX.utils.aoa_to_sheet([['mobile', ...cols], ['9876543210', ...cols.map(k => templateValues[k] || '')]]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Values');
    XLSX.writeFile(book, (selectedTemplate?.name || 'template') + '_values.xlsx');
  };
  const valueKeys = channel === 'whatsapp' && selectedTemplate ? [...slots, 'header'] : slots;
  const filledValues: Record<string, string> = Object.fromEntries(valueKeys.filter(k => templateValues[k]?.trim()).map(k => [k, templateValues[k].trim()]));
  const usedFormat = headerFormat || (filledValues.header && templateValues.header_format);
  if (usedFormat) filledValues.header_format = usedFormat;
  // The flow this campaign's button will start, shown again before sending.
  const chosenFlow = !buttonFlow ? 'Default (whatever is set on this template in Teleobi)'
    : buttonFlow.startsWith('our:') ? 'Our flow: ' + buttonFlow.slice(4)
    : flowOptions.teleobi.find(f => 'tb:' + f.id === buttonFlow)?.name || 'New Teleobi flow (not saved)';
  const canReply = channel === 'whatsapp' && selection.selectionMode === 'manual' &&
    selection.selectedContactKeys.length === 1 && scheduleMode === 'now';
  useEffect(() => { setLastInbound(''); }, [selection.selectedContactKeys[0], channel]);
  const campaignFields = channel === 'whatsapp'
    ? { ...criteria, amount: amount || undefined, date, customMessage,
        templateValues: valueKeys.length ? filledValues : undefined,
        templateValuesByMobile: valueKeys.length && sheetValues ? sheetValues : undefined,
        teleobiFlowId: buttonFlow.startsWith('tb:') ? buttonFlow.slice(3)
          : buttonFlow === 'manual' && manualFlowValid ? manualFlowId.trim() : undefined,
        buttonFlow: buttonFlow.startsWith('our:') ? buttonFlow.slice(4) : undefined,
        lastInboundAt: canReply && lastInbound
          ? new Date(lastInbound + '+05:30').toISOString() : undefined }
    : criteria;

  const handleConfirmSend = async (test = false) => {
    if (channel === 'whatsapp' && !preview?.eligibleRecipients) {
      setConfirmOpen(false);
      setStep(4);
      return;
    }
    if (test && (channel !== 'whatsapp' || selection.selectionMode !== 'manual' ||
        selection.selectedContactKeys.length !== 1 || !preview || preview.eligibleRecipients !== 1 ||
        !window.confirm('Send a real WhatsApp test now to ' + preview.samplePreviews[0].mobile + '?\nButton flow: ' + chosenFlow))) return;
    if (!selectedTemplate) return;
    if (!campaignName.trim()) {
      toast.error('Please enter a campaign name');
      return;
    }
    if (scheduleMode === 'later' && !scheduledAt) {
      toast.error('Please choose a schedule date & time');
      return;
    }

    setSubmitting(true);
    try {
      const created = await campaignApi.createCampaign({
        campaignName: test ? '[Test] ' + campaignName.trim() : campaignName.trim(),
        channel,
        templateId: selectedTemplate.id,
        audienceSources: criteria.audienceSources,
        filterCriteria: campaignFields,
        selectionMode: selection.selectionMode,
        selectedContactKeys: selection.selectedContactKeys,
        excludedContactKeys: selection.excludedContactKeys,
      });

      await campaignApi.sendCampaign(
        created.id,
        scheduleMode === 'later' ? new Date(scheduledAt).toISOString() : undefined
      );

      toast.success(
        scheduleMode === 'later'
          ? 'Campaign scheduled successfully!'
          : 'Campaign queued for background delivery!'
      );
      setConfirmOpen(false);
      navigate(`/admin/campaigns/${created.id}/report`);
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Failed to start campaign');
    } finally {
      setSubmitting(false);
    }
  };

  const currentSample = preview?.samplePreviews[previewIndex] || null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Create Bulk Campaign</h1>
        <p className="text-sm text-slate-500">
          Follow the 6-step wizard to select channel, template, audience filters, preview, and send.
        </p>
      </div>

      {/* Stepper */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
        <div className="flex items-center justify-between min-w-[680px] gap-2">
          {WIZARD_STEPS.map((s, idx) => {
            const done = step > s.id;
            const active = step === s.id;
            return (
              <React.Fragment key={s.id}>
                <button
                  type="button"
                  onClick={() => {
                    if (s.id < step) setStep(s.id);
                  }}
                  className={`flex items-center gap-2 text-xs font-semibold px-3 py-2 rounded-lg transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : done
                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
                      active
                        ? 'bg-white text-indigo-600'
                        : done
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {done ? <Check size={12} /> : s.id}
                  </span>
                  <span>{s.title}</span>
                </button>
                {idx < WIZARD_STEPS.length - 1 && (
                  <div className="flex-1 h-0.5 bg-slate-200 min-w-[16px]" />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* STEP 1: Select Communication Channel */}
      {step === 1 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Step 1: Select Communication Channel
            </h2>
            <p className="text-xs text-slate-500">
              Your selection determines the available message templates and delivery service.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => setChannel('whatsapp')}
              className={`p-6 rounded-xl border-2 text-left transition-all flex items-start gap-4 ${
                channel === 'whatsapp'
                  ? 'border-emerald-500 bg-emerald-50/40 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <MessageCircle size={24} />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">WhatsApp</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Send bulk messages using approved WhatsApp Business templates via Cloud API or
                  configured Webhook.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setChannel('email')}
              className={`p-6 rounded-xl border-2 text-left transition-all flex items-start gap-4 ${
                channel === 'email'
                  ? 'border-blue-500 bg-blue-50/40 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                <Mail size={24} />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Email</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Send personalized HTML & plain-text emails with subject lines and attachments via
                  SMTP.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Select Message Template */}
      {step === 2 && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Step 2: Select {channel === 'whatsapp' ? 'WhatsApp' : 'Email'} Template
              </h2>
              <p className="text-xs text-slate-500">
                Showing only {channel === 'whatsapp' ? 'WhatsApp' : 'Email'} templates. Choose one
                or create a new template.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingTemplate(null);
                setTemplateModalMode('create');
                setTemplateModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
            >
              <Plus size={14} /> Create {channel === 'whatsapp' ? 'WhatsApp' : 'Email'} Template
            </button>
          </div>

          {loadingTemplates ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading templates...</div>
          ) : templates.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 py-12 px-5 text-center shadow-sm">
              <p className="text-sm font-semibold text-slate-900">
                No {channel === 'whatsapp' ? 'WhatsApp' : 'Email'} templates yet
              </p>
              {channel === 'whatsapp' && (
                <>
                  <p className="mt-1 text-xs text-slate-500">Bring in your approved templates from Teleobi.</p>
                  <button
                    type="button"
                    onClick={fetchTeleobiTemplates}
                    disabled={syncingTemplates}
                    className="mt-4 px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-60"
                  >
                    {syncingTemplates ? 'Getting templates...' : 'Get templates from Teleobi'}
                  </button>
                  {syncProblem && <p role="alert" className="mt-3 text-sm text-rose-700">{syncProblem}</p>}
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {templates.map((tpl) => {
                const isSelected = selectedTemplate?.id === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className={`bg-white rounded-xl border-2 p-5 shadow-sm flex flex-col justify-between space-y-4 transition-all ${
                      isSelected ? 'border-indigo-600 ring-2 ring-indigo-100' : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {tpl.category}
                        </span>
                        <StatusBadge status={tpl.status} />
                      </div>
                      <h3 className="font-bold text-slate-900 text-base">{tpl.name}</h3>
                      {tpl.subject && (
                        <div className="text-xs bg-slate-50 p-2 rounded border border-slate-100">
                          <span className="font-semibold">Subject:</span> {tpl.subject}
                        </div>
                      )}
                      <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-100 whitespace-pre-line line-clamp-4">
                        {tpl.messageBody}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-slate-100 gap-2">
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTemplate(tpl);
                            setTemplateModalMode('view');
                            setTemplateModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                        >
                          <Eye size={13} /> View
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTemplate(tpl);
                            setTemplateModalMode('edit');
                            setTemplateModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                        >
                          <Edit3 size={13} /> Edit
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedTemplate(tpl)}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg ${
                          isSelected
                            ? 'bg-indigo-600 text-white'
                            : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                        }`}
                      >
                        {isSelected ? 'Selected ✓' : 'Select Template'}
                      </button>
                    </div>
                    {isSelected && (
                      <button
                        type="button"
                        onClick={goNext}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm"
                      >
                        Continue →
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <TemplateModal
            open={templateModalOpen}
            mode={templateModalMode}
            initialChannel={channel}
            template={editingTemplate}
            onClose={() => setTemplateModalOpen(false)}
            onSaved={(saved) => {
              loadTemplatesForChannel(channel);
              setSelectedTemplate(saved);
            }}
          />
        </div>
      )}

      {/* STEP 3: Select Audience */}
      {step === 3 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Step 3: Select Audience Sources</h2>
            <p className="text-xs text-slate-500">
              Select one or more tables, or upload an Excel to send only to the people in it. Duplicate contacts are
              automatically deduplicated by student ID, mobile number, and email.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {(meta?.audienceSources || []).filter((src) => CAMPAIGN_SOURCES.includes(src.key)).map((src) => {
              const active = criteria.audienceSources.includes(src.key);
              return (
                <button
                  key={src.key}
                  type="button"
                  disabled={excelBusy}
                  onClick={() => toggleAudienceSource(src.key)}
                  className={`p-4 rounded-xl border-2 text-left flex items-center justify-between transition-all ${
                    active
                      ? 'border-indigo-600 bg-indigo-50/50 shadow-sm'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div>
                    <div className="font-bold text-sm text-slate-900">{src.label}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{src.count} records</div>
                  </div>
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center ${
                      active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    <Check size={14} />
                  </div>
                </button>
              );
            })}
            <ExcelAudience file={excelFile} busy={excelBusy} setBusy={setExcelBusy}
              active={criteria.audienceSources.includes('excel_upload')}
              onFile={(file) => {
                setExcelFile(file);
                if (file) chooseSources(['excel_upload'], file.uploadId);
                else if (criteria.audienceSources.includes('excel_upload')) chooseSources([]);
              }}
              onToggle={() => (criteria.audienceSources.includes('excel_upload') ? chooseSources([]) : chooseSources(['excel_upload'], excelFile?.uploadId))} />
          </div>
        </div>
      )}

      {/* STEP 4: Apply Advanced Filters */}
      {step === 4 && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 px-5 py-4 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900">
              Step 4: Apply Advanced Audience Filters
            </h2>
            <p className="text-xs text-slate-500">
              Filter by the columns of the tables you chose, then press Apply Filters to see the list.
            </p>
          </div>

          {channel === 'whatsapp' && (
            <div className="grid gap-4 sm:grid-cols-3 bg-white rounded-xl border p-5 text-sm">
              <label>Date (DD/MM/YYYY)
                <input className="block border rounded-lg p-2 w-full" value={date} onChange={e => setDate(e.target.value)} />
              </label>
              <label>Amount (optional, INR)
                <input className="block border rounded-lg p-2 w-full" value={amount} onChange={e => setAmount(e.target.value)} />
              </label>
              <label>Custom message (template variable)
                <input className="block border rounded-lg p-2 w-full" maxLength={500} value={customMessage} onChange={e => setCustomMessage(e.target.value)} />
              </label>
            </div>
          )}
          {channel === 'whatsapp' && !!selectedTemplate && (
            <div className="bg-white rounded-xl border p-5 text-sm space-y-3">
              <div>
                <h3 className="font-semibold text-slate-900">Template values</h3>
                <p className="text-xs text-slate-500">
                  Plain text goes to every student. Pick a student field (like the name) for values from each
                  student's record, or upload a sheet for values such as order date or amount.
                </p>
              </div>
              <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-lg border whitespace-pre-line">
                {selectedTemplate?.messageBody}
              </div>
              {samplesNote && <p className="text-xs text-emerald-800">{samplesNote}</p>}
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-1">
                <label className="block">
                  <span className="font-semibold text-slate-800">Button flow (after the student taps a button)</span>
                  <select className="block border rounded-lg p-2 w-full mt-1 bg-white" value={buttonFlow}
                    onChange={e => setButtonFlow(e.target.value)}>
                    <option value="">Use the flow set on this template in Teleobi (default)</option>
                    {flowOptions.teleobi.length > 0 && (
                      <optgroup label="Teleobi flows">
                        {flowOptions.teleobi.map(f => (
                          <option key={f.id} value={'tb:' + f.id}>{f.name}{f.status ? ` (${f.status})` : ''}</option>
                        ))}
                      </optgroup>
                    )}
                    <option value="manual">+ Add a Teleobi flow (keyword and ID)…</option>
                    {flowOptions.ours.length > 0 && (
                      <optgroup label="Our Button Replies flows">
                        {flowOptions.ours.map(n => <option key={n} value={'our:' + n}>Flow starting at {n}</option>)}
                      </optgroup>
                    )}
                  </select>
                </label>
                {buttonFlow === 'manual' && (
                  <div className="space-y-2 rounded-lg border bg-white p-2">
                    <label className="block">
                      <span className="text-xs text-slate-700">Flow keyword (exactly as in the flow's first box)</span>
                      <input className="block border rounded-lg p-2 w-full mt-1" value={manualFlowName}
                        onChange={e => setManualFlowName(e.target.value)} placeholder="e.g. tracking" />
                    </label>
                    <label className="block">
                      <span className="text-xs text-slate-700">Teleobi flow ID</span>
                      <input className="block border rounded-lg p-2 w-full mt-1" value={manualFlowId}
                        onChange={e => setManualFlowId(e.target.value.replace(/^.*[?&]id=/, '').replace(/[&#].*$/, ''))}
                        placeholder="Paste the flow link or the ID after id=" />
                      {manualFlowId.trim() && !manualFlowValid &&
                        <span className="text-[11px] text-red-600">Use only letters, numbers, - and _ (up to 64).</span>}
                    </label>
                    <p className="text-[11px] text-slate-500">In Teleobi open Flow Builder, click the pencil on the flow, and copy the page link. The ID is the part after id=.</p>
                    <button type="button" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                      disabled={!manualFlowValid || !manualFlowName.trim()}
                      onClick={async () => {
                        const id = manualFlowId.trim(), name = manualFlowName.trim();
                        try {
                          const saved = flowOptions.teleobi.filter(f => f.saved && f.id !== id).map(f => ({ id: f.id, name: f.name }));
                          await campaignApi.saveTeleobiFlows([...saved, { id, name }]);
                          setFlowOptions(o => ({ ...o, note: '',
                            teleobi: [...o.teleobi.filter(f => f.id !== id), { id, name, status: '', saved: true }] }));
                          setButtonFlow('tb:' + id);
                          setManualFlowId(''); setManualFlowName('');
                          setFlowSaveMsg('Saved. "' + name + '" is now in the list for every campaign.');
                        } catch (err: any) {
                          setFlowSaveMsg('Could not save: ' + (err?.response?.data?.message || err?.message || 'error'));
                        }
                      }}>Save flow to the list</button>
                  </div>
                )}
                {flowSaveMsg && <p className="text-[11px] text-emerald-700">{flowSaveMsg}</p>}
                {(() => {
                  const flow = flowOptions.teleobi.find(f => f.saved && 'tb:' + f.id === buttonFlow);
                  if (!flow) return null;
                  const text = keywordEdit?.id === flow.id ? keywordEdit.text : flow.name;
                  const changed = !!text.trim() && text.trim() !== flow.name;
                  return (
                    <div className="rounded-lg border bg-white p-2 space-y-1">
                      <label className="block text-xs text-slate-700">
                        Keyword sent when the button is tapped
                        <input className="block border rounded-lg p-2 w-full mt-1 text-sm" maxLength={100} value={text}
                          onChange={e => setKeywordEdit({ id: flow.id, text: e.target.value })} />
                      </label>
                      {changed && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                            onClick={async () => {
                              const name = text.trim();
                              const next = flowOptions.teleobi.map(f => f.id === flow.id ? { ...f, name } : f);
                              try {
                                await campaignApi.saveTeleobiFlows(next.filter(f => f.saved).map(f => ({ id: f.id, name: f.name })));
                                setFlowOptions(o => ({ ...o, teleobi: next }));
                                setKeywordEdit(null);
                                setFlowSaveMsg('Saved. The button will now send "' + name.toLowerCase() + '".');
                              } catch (err: any) {
                                setFlowSaveMsg('Could not save: ' + (err?.response?.data?.message || err?.message || 'error'));
                              }
                            }}>Save keyword</button>
                          <span className="text-[11px] text-red-600">Not saved yet. The button still sends "{flow.name.toLowerCase()}".</span>
                        </div>
                      )}
                    </div>
                  );
                })()}
                {buttonFlow.startsWith('tb:') && flowOptions.teleobi.find(f => f.id === buttonFlow.slice(3))?.saved && (
                  <button type="button" className="text-[11px] text-red-600 underline" onClick={async () => {
                    const id = buttonFlow.slice(3);
                    const rest = flowOptions.teleobi.filter(f => f.saved && f.id !== id).map(f => ({ id: f.id, name: f.name }));
                    try {
                      await campaignApi.saveTeleobiFlows(rest);
                      setFlowOptions(o => ({ ...o, teleobi: o.teleobi.filter(f => f.id !== id) }));
                      setButtonFlow(''); setFlowSaveMsg('Removed from the list.');
                    } catch { setFlowSaveMsg('Could not remove the flow.'); }
                  }}>Remove this flow from the list</button>
                )}
                <p className="text-[11px] text-slate-600">
                  {buttonFlow.startsWith('our:')
                    ? 'Taps on this campaign use the rules of that flow on the Button Replies & Flows page.'
                    : buttonFlow.startsWith('tb:') && !flowOptions.teleobi.find(f => 'tb:' + f.id === buttonFlow)?.saved
                      ? 'Seen starting from a button tap before. Test on your own number first.'
                    : buttonFlow.startsWith('tb:') || buttonFlow === 'manual'
                      ? 'The button text stays the same. When tapped, it sends the keyword shown above (in small letters) to Teleobi. It must match the keyword of the published flow, not just the flow name. Correct it in the box above if it differs. Test on your own number first.'
                      : 'Teleobi runs whatever flow is linked to this template\'s buttons.'}
                </p>
                {flowOptions.note && <p className="text-[11px] text-amber-700 break-words">{flowOptions.note}</p>}
              </div>
              {(
                <div className={`rounded-lg border p-3 space-y-1 ${headerFormat ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200'}`}>
                  <label className="block">
                    <span className="font-semibold text-slate-800">
                      {headerFormat === 'IMAGE' ? 'Header image (required)'
                        : headerFormat ? `Header ${headerFormat.toLowerCase()} link (required)`
                        : 'Header image / video / document link (only if this template has one)'}
                    </span>
                    <input className="block border rounded-lg p-2 w-full mt-1 bg-white" maxLength={1000}
                      placeholder="https://… (opens the file directly)"
                      value={templateValues.header || ''}
                      onChange={e => setTemplateValues(v => ({ ...v, header: e.target.value }))} />
                  </label>
                  {(!headerFormat || headerFormat === 'IMAGE') && (
                    <label className={`inline-block rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white cursor-pointer hover:bg-indigo-700 focus-within:ring-2 focus-within:ring-indigo-300 ${uploadingImage ? 'opacity-60' : ''}`}>
                      {uploadingImage ? 'Uploading...' : 'Upload image from computer'}
                      <input type="file" accept="image/*" className="sr-only" disabled={uploadingImage}
                        onChange={e => { const f = e.target.files?.[0]; if (f) void uploadHeaderImage(f); e.target.value = ''; }} />
                    </label>
                  )}
                  {!headerFormat && templateValues.header?.trim() && (
                    <button type="button" className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700"
                      onClick={() => setTemplateValues(v => ({ ...v, header: '' }))}>
                      Remove image (this template has no image)
                    </button>
                  )}
                  <p className="text-[11px] text-slate-600">
                    Upload an image, or paste a public https link that opens the file itself (not a Google Drive page). Images: JPG or PNG,
                    under 5 MB. Same for every student unless the sheet has a "header" column. Leave empty for text-only templates.
                  </p>
                  {/^https:\/\/\S+\.(png|jpe?g|webp)(\?.*)?$/i.test(templateValues.header || '') && (
                    <img src={templateValues.header} alt="Header preview" className="max-h-32 rounded border" />
                  )}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {slots.map(k => {
                  const value = templateValues[k] || '';
                  const dynamic = /\{\{\s*[a-z_]+\s*\}\}/i.test(value);
                  return (
                    <div key={k} className="block">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-emerald-700">{'{{' + k + '}}'}</span>
                        <select aria-label={'Student field for {{' + k + '}}'} value=""
                          className="text-xs border rounded-md px-1.5 py-1 text-slate-600"
                          onChange={e => e.target.value && setTemplateValues(v => ({ ...v, [k]: '{{' + e.target.value + '}}' }))}>
                          <option value="">Use student field…</option>
                          {[['student_name', 'Name'], ['course', 'Course'], ['order_id', 'Order ID'],
                            ['registration_id', 'Registration ID'], ['city', 'City'], ['email', 'Email'],
                            ['mobile', 'Mobile'], ['enrollment_status', 'Enrollment status']].map(([f, label]) => (
                            <option key={f} value={f}>{label}</option>
                          ))}
                        </select>
                      </div>
                      <input className="block border rounded-lg p-2 w-full mt-1" maxLength={1000}
                        value={value}
                        onChange={e => setTemplateValues(v => ({ ...v, [k]: e.target.value }))} />
                      <p className={`text-[11px] mt-0.5 ${sheetSlots.has(k) ? 'text-indigo-700' : dynamic ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {sheetSlots.has(k) ? 'From sheet for each student (box used if a row is blank)'
                          : dynamic ? 'Different for each student' : value.trim() ? 'Same text for every student' : ''}
                      </p>
                    </div>
                  );
                })}
              </div>
              <div className="rounded-lg border border-dashed p-3 space-y-2">
                <p className="text-xs text-slate-600">
                  <span className="font-semibold">Per-student values (optional):</span> upload Excel/CSV with a
                  {' '}<span className="font-mono">mobile</span> column and columns{' '}
                  <span className="font-mono">{slots.join(', ')}</span>.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={downloadSheetTemplate}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg border text-slate-700 hover:bg-slate-50">
                    Download sample sheet
                  </button>
                  <label className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 cursor-pointer">
                    Upload sheet
                    <input type="file" accept=".xlsx,.xls,.csv" className="hidden"
                      onChange={e => { const f = e.target.files?.[0]; if (f) loadSheet(f); e.target.value = ''; }} />
                  </label>
                  {sheetValues && (
                    <button type="button" onClick={() => { setSheetValues(null); setSheetNote(''); }}
                      className="text-xs text-rose-700 underline">Remove sheet</button>
                  )}
                </div>
                {sheetNote && <p className="text-xs text-indigo-800">{sheetNote}</p>}
              </div>
            </div>
          )}
          {channel === 'whatsapp' && (
            <p className="mb-3 rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900">
              For a test, select one contact manually. Check for WA: OK under their mobile number.
              Use Record consent only if the recipient has already agreed to WhatsApp messages.
            </p>
          )}
          <AudienceFilterPanel
            onContinue={goNext}
            criteria={criteria}
            onCriteriaChange={setCriteria}
            selection={selection}
            onSelectionChange={setSelection}
            showWhatsAppConsent={channel === 'whatsapp'}
            showAudienceSources={false}
            tableFilters={{ applied: filtersApplied, setApplied: setFiltersApplied }}
            onTotalChange={setFilteredTotal}
          />
        </div>
      )}

      {/* STEP 5: Preview Campaign */}
      {step === 5 && (
        <div className="space-y-5">
          {loadingPreview || !preview ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Generating personalized message preview...
            </div>
          ) : (
            <>
              <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      Step 5: Campaign Preview & Eligibility Check
                    </h2>
                    <p className="text-xs text-slate-500">
                      Verify recipient counts, contact validity, and personalized variable
                      rendering before sending.
                    </p>
                  </div>
                  <span className="px-3 py-1 rounded-full text-xs font-bold uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
                    Channel: {preview.channel}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-xs text-slate-500">Total Filtered Students</div>
                    <div className="text-xl font-bold text-slate-900 mt-1">
                      {preview.totalFilteredStudents}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200">
                    <div className="text-xs text-indigo-700">Selected Students</div>
                    <div className="text-xl font-bold text-indigo-900 mt-1">
                      {preview.selectedStudents}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                    <div className="text-xs text-emerald-700">Valid Mobile Numbers</div>
                    <div className="text-xl font-bold text-emerald-900 mt-1">
                      {preview.validMobileNumbers}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                    <div className="text-xs text-blue-700">Valid Email Addresses</div>
                    <div className="text-xl font-bold text-blue-900 mt-1">
                      {preview.validEmailAddresses}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-xs text-amber-800">Missing Contact Details</div>
                    <div className="text-xl font-bold text-amber-900 mt-1">
                      {preview.missingContactDetails}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-xs text-rose-700">Ineligible Recipients</div>
                    <div className="text-xl font-bold text-rose-900 mt-1">
                      {preview.ineligibleRecipients}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-teal-50 border border-teal-200 col-span-2">
                    <div className="text-xs text-teal-700 font-semibold">
                      Eligible Recipients Ready to Send
                    </div>
                    <div className="text-xl font-bold text-teal-900 mt-1">
                      {preview.eligibleRecipients}
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                  <span className="font-bold">Selected Template:</span> {preview.template.name} (
                  {preview.template.category})
                </div>
              </div>

              {/* Personalized Message Preview */}
              <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-bold text-slate-900">
                    Personalized Message Preview (Real Student Data)
                  </h3>
                  {preview.samplePreviews.length > 0 && (
                    <div className="flex items-center gap-2">
                      <select
                        value={previewIndex}
                        onChange={(e) => setPreviewIndex(Number(e.target.value))}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white"
                      >
                        {preview.samplePreviews.map((sp, i) => (
                          <option key={sp.contactKey} value={i}>
                            {sp.studentName} ({sp.course || 'No Course'} • {sp.city || 'No City'})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {currentSample ? (
                  <div className="border border-slate-200 rounded-xl p-5 bg-slate-50 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-slate-700">
                        <span className="font-bold">Recipient:</span> {currentSample.studentName} •{' '}
                        {channel === 'whatsapp'
                          ? currentSample.mobile || 'No Mobile'
                          : currentSample.email || 'No Email'}
                      </div>
                      {currentSample.eligible ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 size={14} /> Eligible
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-600 font-semibold">
                          <XCircle size={14} /> Ineligible: {currentSample.ineligibleReason}
                        </span>
                      )}
                    </div>

                    {currentSample.subject && (
                      <div className="bg-white px-4 py-2.5 rounded-lg border border-slate-200 text-xs">
                        <span className="font-semibold text-slate-500">Subject: </span>
                        <span className="font-bold text-slate-900">{currentSample.subject}</span>
                      </div>
                    )}

                    <div className="bg-white p-4 rounded-xl border border-slate-200 text-sm text-slate-800 whitespace-pre-line shadow-sm">
                      {currentSample.messageContent}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">No recipients selected to preview.</p>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* STEP 6: Confirm and Send */}
      {step === 6 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-5 max-w-3xl">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Step 6: Confirm and Send</h2>
            <p className="text-xs text-slate-500">
              Name your campaign and choose to send immediately via background queue or schedule for
              later.
            </p>
          </div>

          {canReply && (
            <label className="block text-sm font-medium text-slate-700">
              Last incoming WhatsApp message from {preview?.samplePreviews[0]?.mobile} (IST)
              <input type="datetime-local" value={lastInbound} onChange={e => setLastInbound(e.target.value)}
                className="block border rounded-lg p-2 my-2" />
              <span className="text-xs text-slate-500">
                Direct text replies only. Verify the time in Teleobi. Leave blank for webhook templates.
              </span>
            </label>
          )}
          {channel === 'whatsapp' && (
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <button type="button" className="rounded-lg bg-emerald-700 text-white px-4 py-2 disabled:opacity-40"
                disabled={submitting || scheduleMode === 'later' || selection.selectionMode !== 'manual' ||
                  selection.selectedContactKeys.length !== 1 || preview?.eligibleRecipients !== 1}
                onClick={() => handleConfirmSend(true)}>Test WhatsApp Message</button>
              Select one consenting recipient manually and choose Send Now. This sends a real message.
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Campaign Name *
            </label>
            <input
              type="text"
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
              placeholder="e.g., CA Inter Indore Orientation Batch Alert"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setScheduleMode('now')}
              className={`p-4 rounded-xl border-2 text-left flex items-center gap-3 ${
                scheduleMode === 'now'
                  ? 'border-indigo-600 bg-indigo-50/50'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <Send size={18} className="text-indigo-600" />
              <div>
                <div className="text-sm font-bold text-slate-900">Send Now</div>
                <div className="text-xs text-slate-500">Process immediately in background queue</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setScheduleMode('later')}
              className={`p-4 rounded-xl border-2 text-left flex items-center gap-3 ${
                scheduleMode === 'later'
                  ? 'border-indigo-600 bg-indigo-50/50'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <Calendar size={18} className="text-indigo-600" />
              <div>
                <div className="text-sm font-bold text-slate-900">Schedule Campaign</div>
                <div className="text-xs text-slate-500">Pick a future date and time</div>
              </div>
            </button>
          </div>

          {scheduleMode === 'later' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Schedule Date & Time *
              </label>
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          )}

          <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-1.5 text-xs text-slate-700">
            <div>
              <span className="font-semibold">Channel:</span> {channel.toUpperCase()}
            </div>
            <div>
              <span className="font-semibold">Template:</span> {selectedTemplate?.name}
            </div>
            {channel === 'whatsapp' && (
              <div>
                <span className="font-semibold">Button flow:</span>{' '}
                <strong className="text-indigo-700">{chosenFlow}</strong>{' '}
                <button type="button" className="text-indigo-600 underline" onClick={() => setStep(4)}>Change</button>
              </div>
            )}
            <div>
              <span className="font-semibold">Eligible Recipients:</span>{' '}
              {preview?.eligibleRecipients ?? totalSelectedCount} (skipped:{' '}
              {preview?.ineligibleRecipients ?? 0})
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-sm"
            >
              <Send size={16} /> {scheduleMode === 'later' ? 'Schedule Campaign' : 'Launch Bulk Send'}
            </button>
          </div>
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          disabled={step === 1}
          onClick={() => setStep((s) => Math.max(1, s - 1))}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft size={16} /> Back
        </button>

        {step < 6 && step !== 4 && (
          <button
            type="button"
            onClick={goNext}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm"
          >
            Continue <ChevronRight size={16} />
          </button>
        )}
      </div>

      {/* Confirmation Dialog */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Confirm Bulk Campaign</h3>
                <p className="text-xs text-slate-500">
                  Please verify before queuing messages for delivery.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-xl p-4 text-xs text-slate-700 space-y-1.5 border border-slate-200">
              <div className="flex items-center gap-1.5">
                <Users size={14} className="text-indigo-600" />
                <span>
                  Sending to <strong>{preview?.eligibleRecipients ?? 0}</strong> eligible recipients
                  via <strong>{channel.toUpperCase()}</strong>
                </span>
              </div>
              <div>
                Campaign: <strong>{campaignName || 'Untitled Campaign'}</strong>
              </div>
              {channel === 'whatsapp' && (
                <div>
                  Button flow: <strong className="text-indigo-700">{chosenFlow}</strong>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleConfirmSend()}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-60"
              >
                {submitting ? 'Queuing...' : 'Confirm & Send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
