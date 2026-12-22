import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Edit3, CornerDownRight, RefreshCw, Power } from 'lucide-react';
import toast from 'react-hot-toast';
import { campaignApi, type ButtonRule } from '../services/api';
import type { MessageTemplate } from '../types/campaign';

const newId = () => Math.random().toString(36).slice(2, 12);
const blank = (templateName = ''): ButtonRule => ({
  id: newId(), name: '', enabled: true, templateName, buttonText: '', replyType: 'text', text: '', values: {}, headerUrl: '',
});
const slotsOf = (body = '') => Array.from(new Set(Array.from(body.matchAll(/\{\{\s*(\d+)\s*\}\}/g), m => m[1])))
  .sort((a, b) => Number(a) - Number(b));
const same = (a = '', b = '') => a.trim().toLowerCase() === b.trim().toLowerCase();

export const ButtonRepliesPage: React.FC = () => {
  const [rules, setRules] = useState<ButtonRule[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [webhookReady, setWebhookReady] = useState(true);
  const [activity, setActivity] = useState<any[]>([]);
  const [editing, setEditing] = useState<ButtonRule | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [checkMobile, setCheckMobile] = useState('');
  const [checkResult, setCheckResult] = useState('');
  const [checking, setChecking] = useState(false);
  const [flowSearch, setFlowSearch] = useState<{ busy: boolean; text: string; note: string }>({ busy: false, text: '', note: '' });
  const findStarts = async () => {
    setFlowSearch({ busy: true, text: '', note: '' });
    try {
      const r = await campaignApi.findFlowStarts();
      const n = Object.keys(r.learned.exact).length;
      setFlowSearch({ busy: false, text: JSON.stringify(r, null, 1), note: r.learned.pattern ? 'Found how Teleobi starts any flow. New campaigns now use it.'
        : n ? `Found how Teleobi starts ${n} flow(s). New campaigns with those flows now use it.`
        : 'No tap in the recent chats started a flow. Copy the result and share it.' });
    } catch (err: any) {
      setFlowSearch({ busy: false, text: '', note: '' });
      toast.error(err?.response?.data?.message || 'Search failed. Is the backend deployed?');
    }
  };
  const runCheck = async () => {
    setChecking(true);
    setCheckResult('');
    try {
      setCheckResult(JSON.stringify(await campaignApi.checkTeleobiButtons(checkMobile), null, 1));
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Check failed. Is the backend deployed?');
    } finally {
      setChecking(false);
    }
  };

  const tplName = (t: MessageTemplate) => t.whatsappTemplateName || t.name;
  const byId = useMemo(() => new Map(templates.map(t => [t.id, t])), [templates]);

  const load = async () => {
    setLoading(true);
    try {
      const [r, t, a] = await Promise.all([
        campaignApi.getButtonRules(), campaignApi.getTemplates('whatsapp'), campaignApi.getButtonActivity().catch(() => []),
      ]);
      setRules(r.rules);
      setWebhookReady(r.webhookReady);
      setTemplates(t.filter(x => x.status === 'Approved'));
      setActivity(a);
    } catch {
      toast.error('Could not load button replies. Is the backend deployed?');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const persist = async (next: ButtonRule[]) => {
    setSaving(true);
    try {
      setRules(await campaignApi.saveButtonRules(next));
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Save failed');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveEditing = async () => {
    if (!editing) return;
    if (!editing.buttonText.trim()) return toast.error('Enter the button text exactly as on WhatsApp');
    if (editing.replyType === 'text' && !editing.text?.trim()) return toast.error('Write the reply text');
    if (editing.replyType === 'template' && !editing.templateId) return toast.error('Pick a reply template');
    const clash = rules.find(r => r.id !== editing.id && same(r.buttonText, editing.buttonText) && same(r.templateName, editing.templateName));
    if (clash) return toast.error('A rule for this button on this template already exists');
    const clean: ButtonRule = { ...editing, text: editing.replyType === 'text' ? editing.text : undefined,
      templateId: editing.replyType === 'template' ? editing.templateId : undefined,
      values: editing.replyType === 'template' ? editing.values : undefined,
      headerUrl: editing.replyType === 'template' ? editing.headerUrl?.trim() || undefined : undefined };
    const exists = rules.some(r => r.id === clean.id);
    if (await persist(exists ? rules.map(r => r.id === clean.id ? clean : r) : [...rules, clean])) {
      toast.success('Saved');
      setEditing(null);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('Delete this button reply?')) return;
    if (await persist(rules.filter(r => r.id !== id))) toast.success('Deleted');
  };
  const toggle = (id: string) => persist(rules.map(r => r.id === id ? { ...r, enabled: !r.enabled } : r));

  // Flow tree: start templates are those that no rule sends as a reply.
  const replyTemplateNames = new Set(rules.filter(r => r.replyType === 'template' && r.templateId)
    .map(r => byId.get(r.templateId!)).filter(Boolean).map(t => tplName(t!).toLowerCase()));
  const starts = Array.from(new Set(rules.map(r => r.templateName))).filter(n => !n || !replyTemplateNames.has(n.toLowerCase()));
  const orphanGroups = Array.from(new Set(rules.map(r => r.templateName))).filter(n => !starts.includes(n));

  const RuleCard: React.FC<{ rule: ButtonRule; depth: number; seen: Set<string> }> = ({ rule, depth, seen }) => {
    const reply = rule.replyType === 'template' ? byId.get(rule.templateId || '') : undefined;
    const nextName = reply ? tplName(reply) : '';
    const children = nextName && !seen.has(nextName.toLowerCase()) && depth < 6
      ? rules.filter(r => same(r.templateName, nextName)) : [];
    return (
      <div className="space-y-2">
        <div className={`rounded-lg border p-3 bg-white flex items-start gap-3 ${rule.enabled ? 'border-slate-200' : 'border-dashed border-slate-300 opacity-60'}`}>
          <div className="flex-1 text-sm space-y-1">
            <div>
              Button <span className="rounded bg-indigo-50 text-indigo-700 px-2 py-0.5 font-semibold">{rule.buttonText}</span>
              {rule.name && <span className="text-xs text-slate-500"> · {rule.name}</span>}
            </div>
            <div className="text-slate-700 flex gap-1">
              <CornerDownRight size={16} className="text-slate-400 shrink-0 mt-0.5" />
              {rule.replyType === 'text'
                ? <span className="whitespace-pre-wrap">Reply: “{rule.text}”</span>
                : <span>Send template <b>{reply ? tplName(reply) : '(deleted template)'}</b>
                    {children.length > 0 && <span className="text-xs text-emerald-700"> · next steps below</span>}</span>}
            </div>
          </div>
          <div className="flex gap-1">
            <button title={rule.enabled ? 'Turn off' : 'Turn on'} onClick={() => toggle(rule.id)}
              className={`p-1.5 rounded ${rule.enabled ? 'text-emerald-600 hover:bg-emerald-50' : 'text-slate-400 hover:bg-slate-100'}`}><Power size={16} /></button>
            <button title="Edit" onClick={() => setEditing({ ...rule })} className="p-1.5 rounded text-slate-600 hover:bg-slate-100"><Edit3 size={16} /></button>
            <button title="Delete" onClick={() => remove(rule.id)} className="p-1.5 rounded text-rose-600 hover:bg-rose-50"><Trash2 size={16} /></button>
          </div>
        </div>
        {(children.length > 0 || (reply && depth < 6)) && (
          <div className="ml-6 pl-4 border-l-2 border-emerald-200 space-y-2">
            {children.map(c => <RuleCard key={c.id} rule={c} depth={depth + 1} seen={new Set([...seen, nextName.toLowerCase()])} />)}
            {reply && (
              <button onClick={() => setEditing(blank(nextName))} className="text-xs font-semibold text-emerald-700 hover:underline">
                + Add next step for a button on {nextName}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const Group: React.FC<{ name: string }> = ({ name }) => (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-900">
          {name ? <>When a student taps a button on <span className="text-indigo-700">{name}</span></> : 'Any template (fallback)'}
        </h3>
        <button onClick={() => setEditing(blank(name))} className="text-xs font-semibold text-indigo-700 hover:underline">+ Add button</button>
      </div>
      {rules.filter(r => same(r.templateName, name)).map(r => <RuleCard key={r.id} rule={r} depth={0} seen={new Set([name.toLowerCase()])} />)}
    </div>
  );

  const replyTpl = editing?.replyType === 'template' ? byId.get(editing.templateId || '') : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Button Replies &amp; Flows</h1>
          <p className="text-sm text-slate-600">
            Choose what goes out when a student taps a WhatsApp button. Reply with a template that has its own buttons to build a flow.
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="px-3 py-2 text-sm rounded-lg border bg-white flex items-center gap-1"><RefreshCw size={14} /> Refresh</button>
          <button onClick={() => setEditing(blank())} className="px-3 py-2 text-sm rounded-lg bg-indigo-600 text-white font-semibold flex items-center gap-1"><Plus size={14} /> New button reply</button>
        </div>
      </div>

      <div className="rounded-xl border border-indigo-200 bg-white p-4 space-y-2 text-sm">
        <div className="font-semibold text-slate-900">Find how Teleobi starts its flows</div>
        <p className="text-xs text-slate-600">
          Reads the button taps in Teleobi's recent chats to see what starts each flow, and uses it for new campaigns.
          It sends nothing and shows no student names or numbers. Takes about a minute.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={flowSearch.busy} onClick={findStarts}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50">{flowSearch.busy ? 'Searching…' : 'Search chats'}</button>
          {flowSearch.text && (
            <button type="button" className="px-4 py-2 rounded-lg border font-semibold"
              onClick={() => navigator.clipboard.writeText(flowSearch.text).then(() => toast.success('Copied'), () => toast.error('Copy failed. Select the text and copy it.'))}>
              Copy result
            </button>
          )}
        </div>
        {flowSearch.note && <p className="text-xs font-semibold text-indigo-800">{flowSearch.note}</p>}
        {flowSearch.text && <textarea readOnly className="w-full h-40 border rounded-lg p-2 font-mono text-xs" value={flowSearch.text} />}
      </div>

      {!webhookReady && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <b>Not live yet:</b> set <code>TELEOBI_WEBHOOK_SECRET</code> on Render, deploy, and add the webhook URL in Teleobi.
          Until then no clicks reach this system, so no replies go out.
        </div>
      )}
      <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
        If a button has a rule here, turn off the Teleobi flow or keyword trigger for that same button, or the student gets two replies.
        Text replies work for 24 hours after the tap; templates work any time. At most 20 auto-replies per student per day.
      </div>

      {loading ? <p className="text-sm text-slate-500">Loading…</p> : rules.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
          No button replies yet. Click <b>New button reply</b> to add the first one.
        </div>
      ) : (
        <div className="space-y-4">
          {starts.map(n => <Group key={n || '_any'} name={n} />)}
          {orphanGroups.length > 0 && <p className="text-xs text-slate-500">Flow steps (also shown above under the step that sends them):</p>}
          {orphanGroups.map(n => <Group key={'o' + n} name={n} />)}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-sm">
        <div className="font-semibold text-slate-900">Button check</div>
        <p className="text-xs text-slate-600">
          Tap a template button on your own test number, then run this. It only reads from Teleobi and sends nothing.
          The result includes that number's last 12 messages, so use your own number.
        </p>
        <div className="flex flex-wrap gap-2">
          <input className="border rounded-lg p-2" placeholder="Your test mobile" value={checkMobile}
            onChange={e => setCheckMobile(e.target.value)} />
          <button type="button" disabled={checking || !checkMobile.trim()} onClick={runCheck}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50">
            {checking ? 'Checking…' : 'Run check'}
          </button>
          {checkResult && (
            <button type="button" className="px-4 py-2 rounded-lg border font-semibold"
              onClick={() => navigator.clipboard.writeText(checkResult).then(() => toast.success('Copied'), () => toast.error('Copy failed. Select the text and copy it.'))}>
              Copy result
            </button>
          )}
        </div>
        {checkResult && <textarea readOnly className="w-full h-48 border rounded-lg p-2 font-mono text-xs" value={checkResult} />}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white">
        <div className="px-4 py-3 border-b font-semibold text-slate-900">Recent clicks and replies</div>
        {activity.length === 0 ? <p className="p-4 text-sm text-slate-500">Nothing yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="bg-slate-50 text-xs text-slate-600 text-left">
                <th className="py-2 px-4">Time (IST)</th><th className="py-2 px-4">Student</th><th className="py-2 px-4">Campaign</th>
                <th className="py-2 px-4">Event</th><th className="py-2 px-4">Detail</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {activity.map(l => {
                  const r = l.response || {};
                  return (
                    <tr key={l.id}>
                      <td className="py-2 px-4 text-xs text-slate-500">{new Date(l.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                      <td className="py-2 px-4 text-xs">{l.recipient?.studentName || '-'}<div className="text-slate-500">{l.recipient?.mobile}</div></td>
                      <td className="py-2 px-4 text-xs">{l.campaign?.campaignName}</td>
                      <td className="py-2 px-4 text-xs">{l.eventType === 'button_click' ? 'Tapped' : 'Auto-reply'}</td>
                      <td className="py-2 px-4 text-xs">
                        {l.eventType === 'button_click' ? <b className="text-indigo-700">{r.button}</b> : (
                          <span className={r.success ? 'text-emerald-700' : 'text-rose-600'}>
                            {r.success ? 'Sent ' : 'Failed '}{r.replyType === 'template' ? r.templateName : 'text'}{r.error ? ': ' + r.error : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !saving && setEditing(null)}>
          <div className="bg-white rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-bold">{rules.some(r => r.id === editing.id) ? 'Edit' : 'New'} button reply</h2>
            <label className="block text-sm">
              <span className="font-semibold">When a button is tapped on template</span>
              <select className="block w-full border rounded-lg p-2 mt-1" value={editing.templateName}
                onChange={e => setEditing({ ...editing, templateName: e.target.value })}>
                <option value="">Any template (fallback)</option>
                {templates.map(t => <option key={t.id} value={tplName(t)}>{tplName(t)}</option>)}
              </select>
            </label>
            <label className="block text-sm">
              <span className="font-semibold">Button text</span>
              <input className="block w-full border rounded-lg p-2 mt-1" maxLength={200} placeholder="Exactly as on WhatsApp, e.g. Yes, interested"
                value={editing.buttonText} onChange={e => setEditing({ ...editing, buttonText: e.target.value })} />
            </label>
            <label className="block text-sm">
              <span className="font-semibold">Name (optional)</span>
              <input className="block w-full border rounded-lg p-2 mt-1" maxLength={100} placeholder="e.g. Interested lead"
                value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} />
            </label>
            <div className="text-sm">
              <span className="font-semibold">Reply with</span>
              <div className="flex gap-4 mt-1">
                <label className="flex items-center gap-1"><input type="radio" checked={editing.replyType === 'text'}
                  onChange={() => setEditing({ ...editing, replyType: 'text' })} /> Text message</label>
                <label className="flex items-center gap-1"><input type="radio" checked={editing.replyType === 'template'}
                  onChange={() => setEditing({ ...editing, replyType: 'template' })} /> Template (can have buttons → next step)</label>
              </div>
            </div>
            {editing.replyType === 'text' ? (
              <label className="block text-sm">
                <textarea className="block w-full border rounded-lg p-2 h-28" maxLength={4096}
                  placeholder="Thanks {{student_name}}! Our team will call you today."
                  value={editing.text || ''} onChange={e => setEditing({ ...editing, text: e.target.value })} />
                <span className="text-[11px] text-slate-500">You can use {'{{student_name}} {{course}} {{city}} {{order_id}} {{registration_id}}'}.</span>
              </label>
            ) : (
              <div className="space-y-2">
                <select className="block w-full border rounded-lg p-2 text-sm" value={editing.templateId || ''}
                  onChange={e => setEditing({ ...editing, templateId: e.target.value, values: {} })}>
                  <option value="">Pick a template…</option>
                  {templates.map(t => <option key={t.id} value={t.id}>{tplName(t)}</option>)}
                </select>
                {replyTpl && (
                  <>
                    <pre className="text-xs whitespace-pre-wrap bg-slate-50 border rounded p-2 max-h-40 overflow-y-auto">{replyTpl.messageBody}</pre>
                    {slotsOf(replyTpl.messageBody).map(k => (
                      <label key={k} className="block text-sm">
                        <span className="font-mono text-indigo-700">{`{{${k}}}`}</span>
                        <input className="block w-full border rounded-lg p-2 mt-1" maxLength={1000}
                          placeholder="Text, or a field like {{student_name}}"
                          value={editing.values?.[k] || ''}
                          onChange={e => setEditing({ ...editing, values: { ...editing.values, [k]: e.target.value } })} />
                      </label>
                    ))}
                    <label className="block text-sm">
                      <span className="font-semibold">Header image link (only if this template has an image header)</span>
                      <input className="block w-full border rounded-lg p-2 mt-1" maxLength={1000} placeholder="https://…"
                        value={editing.headerUrl || ''} onChange={e => setEditing({ ...editing, headerUrl: e.target.value })} />
                    </label>
                  </>
                )}
              </div>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={editing.enabled} onChange={e => setEditing({ ...editing, enabled: e.target.checked })} /> On
            </label>
            <div className="flex justify-end gap-2">
              <button disabled={saving} onClick={() => setEditing(null)} className="px-4 py-2 text-sm rounded-lg border">Cancel</button>
              <button disabled={saving} onClick={saveEditing} className="px-4 py-2 text-sm rounded-lg bg-indigo-600 text-white font-semibold">
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
